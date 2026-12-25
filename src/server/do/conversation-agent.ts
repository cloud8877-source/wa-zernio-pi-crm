import { DurableObject } from "cloudflare:workers";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle, type LifecycleJobContext } from "agents/lifecycle";
import { and, asc, eq } from "drizzle-orm";
import { ensureDefaultAgentProfile, getDb } from "../../db/client";
import * as schema from "../../db/schema";
import {
  buildWhatsAppCrmExtension,
  searchKbFallbackD1,
  turnScopeStorage,
  type SandboxCrmDiff,
  type ToolTraceEntry,
  type TurnExecutionScope,
} from "../pi/extensions/whatsapp-crm";
import { buildModelCollection, hasLiveModelCredentials } from "../pi/models";
import {
  compileWhatsAppPayloads,
  type AgentReplyDraft,
  type CompiledZernioBubble,
  type CompiledZernioSend,
} from "../pi/whatsapp-format";
import { resolveEffectiveEnv } from "../settings-crypto";

export interface InboundMessageItem {
  eventId: string;
  conversationId: string;
  accountId: string;
  waPhone: string;
  displayName?: string | null;
  messageType: string;
  text: string;
  mediaR2Key?: string | null;
  receivedAt?: number;
}

export interface PlaygroundRunRequest {
  message: string;
  systemPrompt?: string;
  provider?: string;
  modelId?: string;
  ragNamespace?: string;
  simulatedWindowClosed?: boolean;
  conversationId?: string;
  contactId?: string;
  accountId?: string;
}

export interface PlaygroundRunResult {
  model: string;
  latencyMs: number;
  status: "done" | "unanswered";
  rawText: string;
  bubbles: CompiledZernioBubble[];
  sandboxDiffs: SandboxCrmDiff[];
  toolTraces: ToolTraceEntry[];
}

type BurstRow = {
  id: number;
  event_id: string;
  conversation_id: string;
  account_id: string;
  wa_phone: string;
  display_name: string | null;
  message_type: string;
  text_body: string;
  media_r2_key: string | null;
  received_at: number;
};

interface FlushBurstPayload {
  conversationId: string;
  contactId: string;
  accountId: string;
}

const ZERNIO_API_BASE = "https://zernio.com/api";
const ZERNIO_TIMEOUT_MS = 15_000;
const MAX_BURST_DELAY_MS = 10_000;

function isZernioOfflineKey(apiKey: string | undefined): boolean {
  if (!apiKey) return true;
  const trimmed = apiKey.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith("zrn_local_placeholder") ||
    lower.startsWith("zrn_replace_me") ||
    lower.endsWith("_replace_me") ||
    lower.endsWith("_placeholder")
  );
}

function redactSecret(text: string, secret: string | undefined): string {
  let out = text.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]");
  if (secret && secret.trim().length > 4) {
    out = out.split(secret.trim()).join("[REDACTED]");
  }
  return out;
}

function matchesTestPhone(waPhone: string, testPhonesJson: string): boolean {
  const senderDigits = waPhone.replace(/\D/g, "");
  if (!senderDigits) return false;

  let entries: unknown;
  try {
    entries = JSON.parse(testPhonesJson);
  } catch {
    return false;
  }
  if (!Array.isArray(entries)) return false;

  for (const item of entries) {
    if (typeof item !== "string") continue;
    const entryDigits = item.replace(/\D/g, "");
    if (!entryDigits) continue;
    if (senderDigits === entryDigits) return true;
    const trimmedEntry = entryDigits.replace(/^0+/, "");
    if (entryDigits.length >= 7 && senderDigits.endsWith(entryDigits)) return true;
    if (senderDigits.length >= 7 && entryDigits.endsWith(senderDigits)) return true;
    if (trimmedEntry.length >= 7 && senderDigits.endsWith(trimmedEntry)) return true;
  }
  return false;
}

async function shouldSkipBecausePaused(
  db: ReturnType<typeof getDb>,
  conv: typeof schema.conversations.$inferSelect | undefined,
  profile: typeof schema.agentProfiles.$inferSelect,
): Promise<boolean> {
  if (!conv?.aiPaused) return false;

  const isManualPause =
    conv.pausedReason === "Paused manually in CRM" ||
    conv.pausedReason === "manual_pause";

  if (
    profile.quietHours > 0 &&
    !isManualPause &&
    Date.now() - conv.updatedAt >= profile.quietHours * 3600_000
  ) {
    await db
      .update(schema.conversations)
      .set({
        aiPaused: false,
        status: "open",
        pausedReason: null,
        updatedAt: Date.now(),
      })
      .where(eq(schema.conversations.id, conv.id));
    return false;
  }

  return true;
}

export class ConversationAgent extends DurableObject<Env> {
  private readonly lifecycle: Lifecycle<Env>;
  private readonly harness: PiHarness;
  private effectiveEnv: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.effectiveEnv = env;

    this.harness = new PiHarness({
      harness: async ({ storage, context, instrument }) => {
        const registry = createRegistry();
        registry.install(
          buildWhatsAppCrmExtension(this.env, (conversationId, body) =>
            this.sendZernioMessage(conversationId, body),
          ),
        );
        return Harness.open(
          storage,
          instrument({
            models: () => buildModelCollection(this.effectiveEnv).models,
            registry,
          }),
          context,
        );
      },
      defaults: {
        maxTurns: 8,
      },
    });

    this.lifecycle = Lifecycle.install(this).use(this.harness);
  }

  async onStart(): Promise<void> {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS inbound_burst_buffer (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT UNIQUE NOT NULL,
        conversation_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        wa_phone TEXT NOT NULL,
        display_name TEXT,
        message_type TEXT NOT NULL,
        text_body TEXT NOT NULL,
        media_r2_key TEXT,
        received_at INTEGER NOT NULL
      )
    `);
  }

  private async sendZernioTyping(conversationId: string, accountId: string): Promise<void> {
    const effEnv = await resolveEffectiveEnv(this.env.DB, this.env);
    this.effectiveEnv = effEnv;
    const apiKey = effEnv.ZERNIO_API_KEY;
    if (isZernioOfflineKey(apiKey)) return;

    try {
      const res = await fetch(
        `${ZERNIO_API_BASE}/v1/inbox/conversations/${encodeURIComponent(conversationId)}/typing`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey.trim()}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ accountId }),
          redirect: "manual",
          signal: AbortSignal.timeout(ZERNIO_TIMEOUT_MS),
        },
      );
      if (res.body) {
        await res.arrayBuffer().catch(() => {});
      }
    } catch {
      // Typing indicators are best-effort; never fail a turn over them.
    }
  }

  private async sendZernioMessage(
    conversationId: string,
    body: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<string> {
    const effEnv = await resolveEffectiveEnv(this.env.DB, this.env);
    this.effectiveEnv = effEnv;
    const apiKey = effEnv.ZERNIO_API_KEY;
    if (isZernioOfflineKey(apiKey)) {
      return `local_msg_${crypto.randomUUID()}`;
    }

    const res = await fetch(
      `${ZERNIO_API_BASE}/v1/inbox/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey ?? crypto.randomUUID(),
        },
        body: JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(ZERNIO_TIMEOUT_MS),
      },
    );

    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Zernio send rejected unexpected redirect (${res.status})`);
    }

    const rawBody = await res.text();
    if (!res.ok) {
      throw new Error(
        `Zernio send failed (${res.status}): ${redactSecret(rawBody.slice(0, 300), apiKey)}`,
      );
    }

    try {
      const parsed = JSON.parse(rawBody) as {
        id?: string;
        messageId?: string;
        message?: { id?: string };
        data?: { id?: string; messageId?: string };
      };
      return (
        parsed.id ||
        parsed.messageId ||
        parsed.message?.id ||
        parsed.data?.id ||
        parsed.data?.messageId ||
        `zrn_${crypto.randomUUID()}`
      );
    } catch {
      return `zrn_${crypto.randomUUID()}`;
    }
  }

  async enqueueInbound(item: InboundMessageItem): Promise<void> {
    await this.lifecycle.start();

    const now = item.receivedAt ?? Date.now();
    const db = getDb(this.env.DB);
    const [globalPaused, profile] = await Promise.all([
      this.env.CACHE_KV.get("global:ai_paused"),
      ensureDefaultAgentProfile(this.env.DB),
    ]);

    const matchedContact = await db.query.contacts.findFirst({
      where: and(
        eq(schema.contacts.zernioAccountId, item.accountId),
        eq(schema.contacts.waPhone, item.waPhone),
      ),
    });

    let contactId: string;
    if (matchedContact) {
      contactId = matchedContact.id;
      await db
        .update(schema.contacts)
        .set({
          ...(item.displayName ? { displayName: item.displayName } : {}),
          lastInboundAt: now,
          updatedAt: now,
        })
        .where(eq(schema.contacts.id, contactId));
    } else {
      contactId = `contact_${crypto.randomUUID()}`;
      await db
        .insert(schema.contacts)
        .values({
          id: contactId,
          zernioAccountId: item.accountId,
          waPhone: item.waPhone,
          displayName: item.displayName ?? null,
          lastInboundAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing();
    }

    const existingConv = await db.query.conversations.findFirst({
      where: eq(schema.conversations.id, item.conversationId),
    });

    const preview = (item.text || `[${item.messageType}]`).trim().slice(0, 160);

    if (!existingConv) {
      await db
        .insert(schema.conversations)
        .values({
          id: item.conversationId,
          contactId,
          zernioAccountId: item.accountId,
          status: "open",
          aiPaused: false,
          windowExpiringFlag: false,
          activeProvider: profile.primaryProvider,
          activeModel: profile.primaryModel,
          unreadCount: 1,
          lastMessagePreview: preview,
          updatedAt: now,
        })
        .onConflictDoNothing();
    } else {
      await db
        .update(schema.conversations)
        .set({
          unreadCount: existingConv.unreadCount + 1,
          lastMessagePreview: preview,
          windowExpiringFlag: false,
          updatedAt: now,
        })
        .where(eq(schema.conversations.id, item.conversationId));
    }

    await db
      .insert(schema.messagesIndex)
      .values({
        id: item.eventId,
        conversationId: item.conversationId,
        direction: "in",
        messageType: item.messageType,
        bodyPreview: preview,
        r2MediaKey: item.mediaR2Key ?? null,
        deliveryStatus: "delivered",
        createdAt: now,
      })
      .onConflictDoNothing();

    // Check operating mode, test-phone filter, and pause / quiet-hours auto-resume after recording CRM state.
    if (globalPaused === "true" || profile.operatingMode === "off") {
      return;
    }

    if (
      profile.operatingMode === "test" &&
      !matchesTestPhone(item.waPhone, profile.testPhonesJson)
    ) {
      return;
    }

    if (await shouldSkipBecausePaused(db, existingConv, profile)) {
      return;
    }

    this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO inbound_burst_buffer
       (event_id, conversation_id, account_id, wa_phone, display_name, message_type, text_body, media_r2_key, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      item.eventId,
      item.conversationId,
      item.accountId,
      item.waPhone,
      item.displayName ?? null,
      item.messageType,
      item.text,
      item.mediaR2Key ?? null,
      now,
    );

    const oldestRows = this.ctx.storage.sql
      .exec<{ oldest: number | null }>(
        "SELECT MIN(received_at) AS oldest FROM inbound_burst_buffer WHERE conversation_id = ?",
        item.conversationId,
      )
      .toArray();
    const oldest = oldestRows[0]?.oldest ?? now;
    const debounceMs = Math.max(250, profile.debounceMs || 2500);
    const dueTime = Math.min(Date.now() + debounceMs, oldest + MAX_BURST_DELAY_MS);

    await this.lifecycle.jobs.push({
      id: "wa-burst-flush",
      fn: "flushInboundBurst",
      time: dueTime,
      payload: {
        conversationId: item.conversationId,
        contactId,
        accountId: item.accountId,
      } satisfies FlushBurstPayload,
      singleflight: true,
    });
  }

  async handleHumanTakeover(conversationId: string, reason = "human_takeover"): Promise<void> {
    await this.lifecycle.start();
    await this.lifecycle.jobs.cancel("wa-burst-flush");
    this.ctx.storage.sql.exec(
      "DELETE FROM inbound_burst_buffer WHERE conversation_id = ?",
      conversationId,
    );
    await this.harness.abort().catch(() => {});

    const db = getDb(this.env.DB);
    await db
      .update(schema.conversations)
      .set({
        aiPaused: true,
        status: "pending_human",
        pausedReason: reason,
        updatedAt: Date.now(),
      })
      .where(eq(schema.conversations.id, conversationId));
  }

  async sendManualHumanReply(
    conversationId: string,
    accountId: string,
    draft: AgentReplyDraft,
    lastInboundAt: number | null,
  ): Promise<{ messageIds: string[]; compiled: CompiledZernioSend }> {
    const effEnv = await resolveEffectiveEnv(this.env.DB, this.env);
    this.effectiveEnv = effEnv;
    await this.handleHumanTakeover(conversationId, "manual_human_reply");
    const compiled = compileWhatsAppPayloads(accountId, draft, lastInboundAt);

    const db = getDb(this.env.DB);
    const messageIds: string[] = [];

    for (const bubble of compiled.payloads) {
      const msgId = await this.sendZernioMessage(conversationId, bubble.body);
      messageIds.push(msgId);
      await db
        .insert(schema.messagesIndex)
        .values({
          id: msgId,
          conversationId,
          direction: "out_human",
          messageType: bubble.messageType,
          bodyPreview: bubble.preview,
          compiledPayloadJson: JSON.stringify(bubble.body),
          deliveryStatus: "sent",
          createdAt: Date.now(),
        })
        .onConflictDoNothing();
    }

    const lastBubble = compiled.payloads[compiled.payloads.length - 1];
    if (lastBubble) {
      await db
        .update(schema.conversations)
        .set({
          lastMessagePreview: lastBubble.preview,
          updatedAt: Date.now(),
        })
        .where(eq(schema.conversations.id, conversationId));
    }

    return { messageIds, compiled };
  }

  async onJob({ job }: LifecycleJobContext): Promise<void> {
    if (job.fn !== "flushInboundBurst") return;

    const payload = job.payload as FlushBurstPayload | undefined;
    if (!payload?.conversationId) return;

    const { conversationId, contactId, accountId } = payload;
    const db = getDb(this.env.DB);

    const [effEnv, globalPaused, conv, contact, profile] = await Promise.all([
      resolveEffectiveEnv(this.env.DB, this.env),
      this.env.CACHE_KV.get("global:ai_paused"),
      db.query.conversations.findFirst({
        where: eq(schema.conversations.id, conversationId),
      }),
      db.query.contacts.findFirst({
        where: eq(schema.contacts.id, contactId),
      }),
      ensureDefaultAgentProfile(this.env.DB),
    ]);
    this.effectiveEnv = effEnv;

    const buffered = this.ctx.storage.sql
      .exec<BurstRow>(
        "SELECT * FROM inbound_burst_buffer WHERE conversation_id = ? ORDER BY received_at ASC, id ASC",
        conversationId,
      )
      .toArray();

    this.ctx.storage.sql.exec(
      "DELETE FROM inbound_burst_buffer WHERE conversation_id = ?",
      conversationId,
    );

    if (buffered.length === 0) return;
    if (globalPaused === "true" || profile.operatingMode === "off") return;

    const senderPhone = contact?.waPhone || buffered[buffered.length - 1]?.wa_phone || "";
    if (
      profile.operatingMode === "test" &&
      !matchesTestPhone(senderPhone, profile.testPhonesJson)
    ) {
      return;
    }

    if (await shouldSkipBecausePaused(db, conv, profile)) return;

    await this.sendZernioTyping(conversationId, accountId);

    const combinedMessage = buffered
      .map((row) => {
        const mediaNote = row.media_r2_key ? ` [attachment: ${row.media_r2_key}]` : "";
        return `${row.text_body}${mediaNote}`.trim();
      })
      .filter((line) => line.length > 0)
      .join("\n");

    const modelCollection = buildModelCollection(effEnv);
    const primaryModel = modelCollection.resolveModel(
      conv?.activeProvider || profile.primaryProvider,
      conv?.activeModel || profile.primaryModel,
    );
    const fallbackModel = modelCollection.resolveModel(
      profile.fallbackProvider,
      profile.fallbackModel,
    );

    const { session: rootSession } = await this.harness.root();
    await rootSession.setModel(primaryModel);

    const scope: TurnExecutionScope = {
      systemPrompt: profile.systemPrompt,
      mode: "live",
      conversationId,
      contactId,
      zernioAccountId: accountId,
      lastInboundAt: contact?.lastInboundAt ?? buffered[buffered.length - 1].received_at,
      ragNamespace: profile.ragNamespace || "default",
      activeModelLabel: `${primaryModel.provider}/${primaryModel.id}`,
      sentPayloads: [],
      sandboxDiffs: [],
      toolTraces: [],
    };

    await turnScopeStorage.run(scope, async () => {
      const operationId = `burst-${conversationId}-${Date.now()}`;
      let result: { status: "done" | "unanswered"; text?: string } | undefined;

      try {
        result = await this.harness.prompt(combinedMessage, { operationId });
      } catch {
        result = { status: "unanswered" };
      }

      const fallbackDiffers =
        fallbackModel.provider !== primaryModel.provider ||
        fallbackModel.id !== primaryModel.id;

      if ((!result || result.status === "unanswered") && fallbackDiffers) {
        scope.activeModelLabel = `${fallbackModel.provider}/${fallbackModel.id}`;
        await rootSession.setModel(fallbackModel);
        try {
          result = await this.harness.prompt(combinedMessage, {
            operationId: `${operationId}-fallback`,
          });
        } catch {
          result = { status: "unanswered" };
        }
      }

      const escalatedToHuman = scope.toolTraces.some(
        (t) => t.tool === "crm_escalate_to_human",
      );

      if (escalatedToHuman && scope.sentPayloads.length === 0) {
        const handoverText =
          profile.handoverMessage?.trim() ||
          "Thanks for your message! A team member will reply to you here shortly.";
        const compiled = compileWhatsAppPayloads(
          accountId,
          { mode: "text", text: handoverText },
          scope.lastInboundAt,
        );
        for (const bubble of compiled.payloads) {
          const msgId = await this.sendZernioMessage(conversationId, bubble.body);
          scope.sentPayloads.push(bubble);
          await db
            .insert(schema.messagesIndex)
            .values({
              id: msgId,
              conversationId,
              direction: "out_ai",
              messageType: bubble.messageType,
              bodyPreview: bubble.preview,
              compiledPayloadJson: JSON.stringify(bubble.body),
              deliveryStatus: "sent",
              modelUsed: scope.activeModelLabel,
              createdAt: Date.now(),
            })
            .onConflictDoNothing();
        }

        const lastBubble = compiled.payloads[compiled.payloads.length - 1];
        if (lastBubble) {
          await db
            .update(schema.conversations)
            .set({
              lastMessagePreview: lastBubble.preview,
              updatedAt: Date.now(),
            })
            .where(eq(schema.conversations.id, conversationId));
        }
      } else if (scope.sentPayloads.length === 0 && result?.text?.trim()) {
        const compiled = compileWhatsAppPayloads(
          accountId,
          { mode: "text", text: result.text.trim() },
          scope.lastInboundAt,
        );
        for (const bubble of compiled.payloads) {
          const msgId = await this.sendZernioMessage(conversationId, bubble.body);
          scope.sentPayloads.push(bubble);
          await db
            .insert(schema.messagesIndex)
            .values({
              id: msgId,
              conversationId,
              direction: "out_ai",
              messageType: bubble.messageType,
              bodyPreview: bubble.preview,
              compiledPayloadJson: JSON.stringify(bubble.body),
              deliveryStatus: "sent",
              modelUsed: scope.activeModelLabel,
              createdAt: Date.now(),
            })
            .onConflictDoNothing();
        }

        const lastBubble = compiled.payloads[compiled.payloads.length - 1];
        if (lastBubble) {
          await db
            .update(schema.conversations)
            .set({
              lastMessagePreview: lastBubble.preview,
              updatedAt: Date.now(),
            })
            .where(eq(schema.conversations.id, conversationId));
        }
      }
    });
  }

  async exportLiveHistory(
    conversationId?: string,
  ): Promise<Array<{ role: "user" | "assistant"; text: string }>> {
    await this.lifecycle.start();

    if (conversationId) {
      const db = getDb(this.env.DB);
      const rows = await db
        .select()
        .from(schema.messagesIndex)
        .where(eq(schema.messagesIndex.conversationId, conversationId))
        .orderBy(asc(schema.messagesIndex.createdAt))
        .limit(40);

      return rows
        .filter((r) => r.direction === "in" || r.direction === "out_ai" || r.direction === "out_human")
        .map((r) => ({
          role: r.direction === "in" ? ("user" as const) : ("assistant" as const),
          text: r.bodyPreview ?? "",
        }));
    }

    const entries = await this.harness.messages();
    const history: Array<{ role: "user" | "assistant"; text: string }> = [];

    for (const entry of entries) {
      for (const msg of entry.model ?? []) {
        if (msg.role === "user") {
          const text =
            typeof msg.content === "string"
              ? msg.content
              : msg.content
                  .filter((b): b is { type: "text"; text: string } => b.type === "text")
                  .map((b) => b.text)
                  .join("\n");
          if (text.trim()) history.push({ role: "user", text: text.trim() });
        } else if (msg.role === "assistant") {
          const text = msg.content
            .filter((b): b is { type: "text"; text: string } => b.type === "text")
            .map((b) => b.text)
            .join("\n");
          if (text.trim()) history.push({ role: "assistant", text: text.trim() });
        }
      }
    }

    return history;
  }

  async runPlaygroundTest(
    req: PlaygroundRunRequest & {
      seedHistory?: Array<{ role: "user" | "assistant"; text: string }>;
    },
  ): Promise<PlaygroundRunResult> {
    await this.lifecycle.start();

    const startedAt = Date.now();
    const [effEnv, profile] = await Promise.all([
      resolveEffectiveEnv(this.env.DB, this.env),
      ensureDefaultAgentProfile(this.env.DB),
    ]);
    this.effectiveEnv = effEnv;
    const chosenProvider = req.provider || profile.primaryProvider;
    const chosenModelId = req.modelId || profile.primaryModel;

    const modelCollection = buildModelCollection(effEnv);
    const resolvedModel = modelCollection.resolveModel(chosenProvider, chosenModelId);

    const simulatedLastInboundAt = req.simulatedWindowClosed
      ? Date.now() - 25 * 60 * 60 * 1000
      : Date.now() - 60_000;

    const sandboxScope: TurnExecutionScope = {
      systemPrompt: req.systemPrompt ?? profile.systemPrompt,
      mode: "sandbox",
      conversationId: req.conversationId || "sandbox_playground",
      contactId: req.contactId || "sandbox_contact",
      zernioAccountId: req.accountId || effEnv.ZERNIO_DEFAULT_ACCOUNT_ID || "sandbox_account",
      lastInboundAt: simulatedLastInboundAt,
      ragNamespace: req.ragNamespace || profile.ragNamespace || "default",
      activeModelLabel: `${resolvedModel.provider}/${resolvedModel.id}`,
      sentPayloads: [],
      sandboxDiffs: [],
      toolTraces: [],
    };

    const promptText =
      req.seedHistory && req.seedHistory.length > 0
        ? [
            "[Prior conversation transcript]",
            ...req.seedHistory.map((h) => `${h.role === "user" ? "Customer" : "Agent"}: ${h.text}`),
            "",
            "[New customer message]",
            req.message,
          ].join("\n")
        : req.message;

    return turnScopeStorage.run(sandboxScope, async () => {
      let fallbackReason: string | null = null;

      if (hasLiveModelCredentials(effEnv, chosenProvider)) {
        try {
          const sandboxSession = await this.harness.sessions.create({
            agent: {
              model: {
                provider: resolvedModel.provider,
                modelId: resolvedModel.id,
              },
            },
          });

          const res = await sandboxSession.prompt(promptText, {
            operationId: `sandbox-${crypto.randomUUID()}`,
          });

          if (res.status === "done") {
            if (sandboxScope.sentPayloads.length === 0 && res.text?.trim()) {
              const compiled = compileWhatsAppPayloads(
                sandboxScope.zernioAccountId,
                { mode: "text", text: res.text.trim() },
                sandboxScope.lastInboundAt,
              );
              sandboxScope.sentPayloads.push(...compiled.payloads);
            }

            return {
              model: sandboxScope.activeModelLabel,
              latencyMs: Date.now() - startedAt,
              status: "done",
              rawText: res.text ?? "",
              bubbles: sandboxScope.sentPayloads,
              sandboxDiffs: sandboxScope.sandboxDiffs,
              toolTraces: sandboxScope.toolTraces,
            };
          }

          fallbackReason = `Live model returned status="${res.status}"${res.reason ? ` (${res.reason})` : ""}`;
        } catch (err) {
          fallbackReason = err instanceof Error ? err.message : "Live model invocation failed";
        }
      } else {
        fallbackReason = `No live credentials configured for provider "${chosenProvider}"`;
      }

      // Deterministic offline simulation inside sandboxScope (never writes to live D1).
      const kbStart = Date.now();
      const kbMatches = await searchKbFallbackD1(
        this.env.DB,
        sandboxScope.ragNamespace,
        req.message,
        4,
      );
      sandboxScope.toolTraces.push({
        tool: "kb_search",
        input: { query: req.message, namespace: sandboxScope.ragNamespace, topK: 4 },
        outputSummary:
          kbMatches.length > 0
            ? `Found ${kbMatches.length} D1 chunk(s): ${kbMatches.map((m) => m.title).join(", ")}`
            : `No matching KB chunks in namespace "${sandboxScope.ragNamespace}"`,
        durationMs: Date.now() - kbStart,
      });

      const lower = req.message.toLowerCase();

      const emailMatch = req.message.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
      const companyMatch = req.message.match(/\b(?:at|from|company(?:\s+is)?)\s+([A-Z][A-Za-z0-9&.\- ]{1,30})/);
      if (
        emailMatch ||
        companyMatch ||
        /\b(price|pricing|quote|plan|budget|enterprise|company|email)\b/.test(lower)
      ) {
        const changes: Record<string, unknown> = {
          leadScore: 75,
          dealStage: "qualified",
          notes: `Playground inquiry: ${req.message.slice(0, 120)}`,
        };
        if (emailMatch) changes.email = emailMatch[0];
        if (companyMatch) changes.company = companyMatch[1].trim();
        if (/\b(price|pricing|quote|plan|enterprise)\b/.test(lower)) {
          changes.dealTitle = "WhatsApp Plan Inquiry";
        }

        sandboxScope.sandboxDiffs.push({
          tool: "crm_update_lead",
          target: `contact:${sandboxScope.contactId}`,
          changes,
        });
        sandboxScope.toolTraces.push({
          tool: "crm_update_lead",
          input: changes,
          outputSummary: `Sandbox lead diff recorded (${Object.keys(changes).join(", ")})`,
          durationMs: 1,
        });
      }

      const needsEscalation = /\b(human|refund|agent|billing|dispute|manager|complaint)\b/.test(
        lower,
      );
      if (needsEscalation) {
        const reason = "Customer requested human assistance or billing/refund resolution";
        sandboxScope.sandboxDiffs.push({
          tool: "crm_escalate_to_human",
          target: `conversation:${sandboxScope.conversationId}`,
          changes: { aiPaused: true, status: "pending_human", pausedReason: reason },
        });
        sandboxScope.toolTraces.push({
          tool: "crm_escalate_to_human",
          input: { reason },
          outputSummary: `Sandbox escalation diff recorded: ${reason}`,
          durationMs: 1,
        });
      }

      const kbSnippet =
        kbMatches.length > 0
          ? `From *${kbMatches[0].title}*: ${kbMatches[0].content.slice(0, 260).trim()}`
          : "";

      let draft: AgentReplyDraft;
      let rawText: string;

      if (/\b(list|catalog|menu|options)\b/.test(lower)) {
        rawText = kbSnippet
          ? `${kbSnippet}\n\nSelect an option below to continue.`
          : "Here are the available options you can explore right now:";
        draft = {
          mode: "list",
          body: rawText,
          buttonText: "View options",
          sections: [
            {
              title: "Popular choices",
              rows: [
                { id: "plan_starter", title: "Starter Plan", description: "Best for small teams" },
                { id: "plan_pro", title: "Pro Plan", description: "Includes automation & CRM" },
                { id: "talk_sales", title: "Talk to Sales", description: "Custom enterprise quote" },
              ],
            },
          ],
        };
      } else if (/\b(price|pricing|plan|demo|book|button|choose)\b/.test(lower)) {
        rawText = kbSnippet
          ? `${kbSnippet}\n\nHow would you like to proceed?`
          : "Thanks for asking about our plans! How would you like to proceed?";
        draft = {
          mode: "buttons",
          body: rawText,
          buttons: [
            { id: "view_pricing", title: "See pricing" },
            { id: "book_demo", title: "Book a demo" },
            { id: "talk_human", title: "Talk to a human" },
          ],
        };
      } else if (needsEscalation) {
        rawText =
          "I've flagged this conversation for a human specialist right away. Someone from our team will follow up with you shortly.";
        draft = { mode: "text", text: rawText };
      } else {
        rawText = kbSnippet
          ? `${kbSnippet}\n\nLet me know if you'd like more details or a tailored quote!`
          : `Thanks for reaching out! I received your message ("${req.message.slice(0, 120)}") and can help with pricing, product details, or connecting you with our team.`;
        draft = { mode: "text", text: rawText };
      }

      const compiled = compileWhatsAppPayloads(
        sandboxScope.zernioAccountId,
        draft,
        sandboxScope.lastInboundAt,
      );
      sandboxScope.sentPayloads.push(...compiled.payloads);

      sandboxScope.toolTraces.push({
        tool: "[LOCAL-SIMULATION]",
        input: { provider: chosenProvider, modelId: chosenModelId },
        outputSummary: `Deterministic offline preview used (${fallbackReason})`,
        durationMs: Date.now() - startedAt,
      });

      return {
        model: `${sandboxScope.activeModelLabel} (local-simulation)`,
        latencyMs: Date.now() - startedAt,
        status: "done",
        rawText,
        bubbles: sandboxScope.sentPayloads,
        sandboxDiffs: sandboxScope.sandboxDiffs,
        toolTraces: sandboxScope.toolTraces,
      };
    });
  }
}
