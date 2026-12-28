import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { and, desc, eq } from "drizzle-orm";
import {
  type AgentProfile,
  ensureDefaultAgentProfile,
  getDb,
} from "../../db/client";
import * as schema from "../../db/schema";
import {
  authConfigProblem,
  clearAdminSessionCookie,
  createAdminSessionCookie,
  requireAdminRequest,
  verifyAdminSession,
  verifyPasscode,
} from "../auth";
import type {
  ConversationAgent,
  PlaygroundRunRequest,
  PlaygroundRunResult,
} from "../do/conversation-agent";
import {
  deleteKbDocument,
  getKbDocumentDetail,
  type KbIngestJob,
  processKbIngestJob,
  searchKbChunksD1,
  upsertKbDocument,
} from "../kb/ingest";
import { readInboxVersion, readThreadMessages } from "../inbox";
import type { AgentReplyDraft } from "../pi/whatsapp-format";
import {
  type CredentialsStatusSnapshot,
  getCredentialsStatus,
  getOrCreateMcpToken,
  isPlaceholderSecret,
  type McpScope,
  resolveEffectiveEnv,
  saveWorkspaceSecret,
  SECRET_KEY_NAMES,
  type SecretKeyName,
} from "../settings-crypto";
import {
  appOrigin,
  assertKnownModel,
  checkWebhook,
  connectWhatsAppNumber,
  type OperatingMode,
  pauseConcierge,
  readSetupReadiness,
  saveCredentials,
  type SetupReadiness,
  updateConcierge,
  webhookUrlFor,
} from "../setup";
import {
  type ZernioAccount,
  type ZernioWebhookHealth,
  ZernioWhatsAppClient,
} from "../zernio/client";

export type ContactRow = typeof schema.contacts.$inferSelect;
export type ConversationRow = typeof schema.conversations.$inferSelect;
export type DealRow = typeof schema.deals.$inferSelect;
export type DealStage = DealRow["stage"];
export type MessageRow = typeof schema.messagesIndex.$inferSelect;
export type KbDocumentRow = typeof schema.kbDocuments.$inferSelect;

export interface EnrichedConversationRow extends ConversationRow {
  contactName: string | null;
  contactPhone: string | null;
  contactCompany: string | null;
  contactLastInboundAt: number | null;
}

export interface SetupReadinessSummary extends SetupReadiness {
  stepsCompleted: number;
  totalSteps: number;
  kbReady: boolean;
  /** The saved choice. Nothing is answered while `globalPaused` is true, whatever this says. */
  operatingMode: OperatingMode;
}

export interface SettingsHubData {
  profile: AgentProfile;
  globalPaused: boolean;
  credentials: CredentialsStatusSnapshot;
  webhookUrl: string;
  mcpUrl: string;
  /** Always false: there is no built-in development passcode any more. */
  usingDevPasscode: boolean;
}

export interface DashboardOverview {
  conversations: EnrichedConversationRow[];
  contactsCount: number;
  deals: DealRow[];
  kbDocuments: KbDocumentRow[];
  profile: AgentProfile;
  globalPaused: boolean;
  setup: SetupReadinessSummary;
  /** Stamp of the chat list, read before the list itself. See `readInboxVersion`. */
  inboxVersion: string;
}

export interface ConversationThread {
  /** Stamp of this chat, read before the chat itself. See `readInboxVersion`. */
  version: string;
  conversation: ConversationRow;
  contact: ContactRow | null;
  messages: MessageRow[];
}

function isLocalPublicUrl(url: string | undefined): boolean {
  if (!url?.trim()) return true;
  try {
    const { hostname } = new URL(url.trim());
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function getRequestOrigin(request: Request, envObj: Env): string {
  try {
    return new URL(request.url).origin;
  } catch {
    const configured = envObj.PUBLIC_APP_URL?.trim();
    if (configured) return configured.replace(/\/+$/, "");
    return "http://localhost:5173";
  }
}

const webhookOrigin = (request: Request) => appOrigin(env, getRequestOrigin(request, env));

function redactText(text: string, secret?: string): string {
  let out = text.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]");
  if (secret && secret.trim().length > 4) {
    out = out.replaceAll(secret.trim(), "[redacted]");
  }
  return out;
}

export const getAuthSessionFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ authenticated: boolean; usingDevFallback: boolean }> => {
    return {
      authenticated: await verifyAdminSession(getRequest(), env),
      usingDevFallback: false,
    };
  },
);

export const loginWithPasscodeFn = createServerFn({ method: "POST" })
  .validator((input: { passcode: string }) => input)
  .handler(async ({ data }): Promise<{ ok: boolean; error?: string }> => {
    const problem = authConfigProblem(env);
    if (problem) return { ok: false, error: problem };
    const passcode = typeof data?.passcode === "string" ? data.passcode : "";
    const valid = await verifyPasscode(passcode, env);
    if (!valid) {
      return { ok: false, error: "Invalid passcode" };
    }
    const cookie = await createAdminSessionCookie(env);
    setResponseHeader("set-cookie", cookie);
    return { ok: true };
  });

export const logoutAdminFn = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ ok: true }> => {
    setResponseHeader("set-cookie", clearAdminSessionCookie());
    return { ok: true };
  },
);

export const getDashboardOverviewFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<DashboardOverview> => {
    const request = getRequest();
    await requireAdminRequest(request, env);
    const db = getDb(env.DB);
    const inboxVersion = await readInboxVersion(env.DB);

    const [
      conversations,
      contactRows,
      deals,
      kbDocuments,
      profile,
      globalPausedRaw,
    ] = await Promise.all([
      db
        .select()
        .from(schema.conversations)
        .orderBy(desc(schema.conversations.updatedAt))
        .limit(100),
      db.select().from(schema.contacts).limit(500),
      db
        .select()
        .from(schema.deals)
        .orderBy(desc(schema.deals.updatedAt))
        .limit(200),
      db
        .select()
        .from(schema.kbDocuments)
        .orderBy(desc(schema.kbDocuments.createdAt))
        .limit(100),
      ensureDefaultAgentProfile(env.DB),
      env.CACHE_KV.get("global:ai_paused"),
    ]);
    const readiness = await readSetupReadiness(env, webhookOrigin(request), profile);

    const contactMap = new Map(contactRows.map((c) => [c.id, c]));
    const enriched: EnrichedConversationRow[] = conversations.map((c) => {
      const contact = contactMap.get(c.contactId);
      return {
        ...c,
        contactName: contact?.displayName ?? null,
        contactPhone: contact?.waPhone ?? null,
        contactCompany: contact?.company ?? null,
        contactLastInboundAt: contact?.lastInboundAt ?? null,
      };
    });

    const kbReady = kbDocuments.some((d) => d.status === "ready");
    const stepsCompleted = [
      readiness.zernioReady,
      readiness.whatsappConnected,
      readiness.webhookReady,
      readiness.aiReady,
      kbReady,
    ].filter(Boolean).length;

    const setup: SetupReadinessSummary = {
      ...readiness,
      stepsCompleted,
      totalSteps: 5,
      kbReady,
      operatingMode: profile.operatingMode,
    };

    return {
      conversations: enriched,
      contactsCount: contactRows.length,
      deals,
      kbDocuments,
      profile,
      globalPaused: globalPausedRaw === "true",
      setup,
      inboxVersion,
    };
  },
);

/** Asked every few seconds by open chat pages, so it must stay cheap. */
export const getInboxVersionFn = createServerFn({ method: "GET" })
  .validator((input: { conversationId?: string }) => input)
  .handler(async ({ data }): Promise<string> => {
    await requireAdminRequest(getRequest(), env);
    return readInboxVersion(env.DB, data.conversationId);
  });

export const getConversationThreadFn = createServerFn({ method: "GET" })
  .validator((conversationId: string) => conversationId)
  .handler(async ({ data: conversationId }): Promise<ConversationThread | null> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    const version = await readInboxVersion(env.DB, conversationId);
    const conversation = await db.query.conversations.findFirst({
      where: eq(schema.conversations.id, conversationId),
    });
    if (!conversation) return null;

    const [contact, messages] = await Promise.all([
      db.query.contacts.findFirst({
        where: eq(schema.contacts.id, conversation.contactId),
      }),
      readThreadMessages(env.DB, conversation.id),
    ]);

    return {
      version,
      conversation,
      contact: contact ?? null,
      messages,
    };
  });

export const toggleConversationAiFn = createServerFn({ method: "POST" })
  .validator((input: { conversationId: string; aiPaused: boolean }) => input)
  .handler(async ({ data }): Promise<{ ok: true }> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    const conv = await db.query.conversations.findFirst({
      where: eq(schema.conversations.id, data.conversationId),
    });
    if (!conv) {
      throw new Error(`Conversation not found: ${data.conversationId}`);
    }

    if (data.aiPaused) {
      const doKey = `${conv.zernioAccountId}:${conv.id}`;
      const agent = env.CONVERSATION_AGENT.getByName(doKey);
      await agent.handleHumanTakeover(conv.id, "manual_pause");
    } else {
      await db
        .update(schema.conversations)
        .set({
          aiPaused: false,
          status: "open",
          pausedReason: null,
          updatedAt: Date.now(),
        })
        .where(eq(schema.conversations.id, conv.id));
    }

    return { ok: true };
  });

export const sendHumanWhatsAppReplyFn = createServerFn({ method: "POST" })
  .validator((input: { conversationId: string; draft: AgentReplyDraft }) => input)
  .handler(
    async ({
      data,
    }): Promise<{ sent: number; messageIds: string[]; warnings: string[] }> => {
      await requireAdminRequest(getRequest(), env);
      const db = getDb(env.DB);

      const conv = await db.query.conversations.findFirst({
        where: eq(schema.conversations.id, data.conversationId),
      });
      if (!conv) {
        throw new Error(`Conversation not found: ${data.conversationId}`);
      }

      const contact = await db.query.contacts.findFirst({
        where: eq(schema.contacts.id, conv.contactId),
      });

      const doKey = `${conv.zernioAccountId}:${conv.id}`;
      const agent = env.CONVERSATION_AGENT.getByName(doKey);
      const { messageIds, compiled } = (await agent.sendManualHumanReply(
        conv.id,
        conv.zernioAccountId,
        data.draft,
        contact?.lastInboundAt ?? null,
      )) as unknown as Awaited<ReturnType<ConversationAgent["sendManualHumanReply"]>>;

      await db
        .update(schema.conversations)
        .set({ unreadCount: 0, updatedAt: Date.now() })
        .where(eq(schema.conversations.id, conv.id));

      return {
        sent: messageIds.length,
        messageIds,
        warnings: compiled.warnings,
      };
    },
  );

export const listContactsAndDealsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ contacts: ContactRow[]; deals: DealRow[] }> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    const [contacts, deals] = await Promise.all([
      db
        .select()
        .from(schema.contacts)
        .orderBy(desc(schema.contacts.updatedAt))
        .limit(500),
      db
        .select()
        .from(schema.deals)
        .orderBy(desc(schema.deals.updatedAt))
        .limit(500),
    ]);

    return { contacts, deals };
  },
);

export const upsertContactFn = createServerFn({ method: "POST" })
  .validator(
    (input: {
      id?: string;
      waPhone: string;
      displayName?: string;
      company?: string;
      email?: string;
      leadScore?: number;
      tags?: string[];
      notes?: string;
    }) => input,
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    const normalizedPhone = data.waPhone.replace(/\D/g, "") || data.waPhone.trim();
    if (!normalizedPhone) {
      throw new Error("WhatsApp phone number is required");
    }

    const now = Date.now();
    const effEnv = await resolveEffectiveEnv(env.DB, env);
    const accountId = effEnv.ZERNIO_DEFAULT_ACCOUNT_ID || "default";
    const clampedScore =
      typeof data.leadScore === "number" && Number.isFinite(data.leadScore)
        ? Math.min(100, Math.max(0, Math.round(data.leadScore)))
        : undefined;
    const cleanTags = Array.isArray(data.tags)
      ? data.tags.map((t) => t.trim()).filter(Boolean)
      : undefined;

    if (data.id) {
      await db
        .update(schema.contacts)
        .set({
          waPhone: normalizedPhone,
          ...(data.displayName !== undefined
            ? { displayName: data.displayName.trim() || null }
            : {}),
          ...(data.company !== undefined ? { company: data.company.trim() || null } : {}),
          ...(data.email !== undefined ? { email: data.email.trim() || null } : {}),
          ...(clampedScore !== undefined ? { leadScore: clampedScore } : {}),
          ...(cleanTags !== undefined ? { tagsJson: JSON.stringify(cleanTags) } : {}),
          ...(data.notes !== undefined ? { notes: data.notes.trim() || null } : {}),
          updatedAt: now,
        })
        .where(eq(schema.contacts.id, data.id));

      return { id: data.id };
    }

    const existing = await db.query.contacts.findFirst({
      where: and(
        eq(schema.contacts.zernioAccountId, accountId),
        eq(schema.contacts.waPhone, normalizedPhone),
      ),
    });

    if (existing) {
      await db
        .update(schema.contacts)
        .set({
          ...(data.displayName !== undefined
            ? { displayName: data.displayName.trim() || null }
            : {}),
          ...(data.company !== undefined ? { company: data.company.trim() || null } : {}),
          ...(data.email !== undefined ? { email: data.email.trim() || null } : {}),
          ...(clampedScore !== undefined ? { leadScore: clampedScore } : {}),
          ...(cleanTags !== undefined ? { tagsJson: JSON.stringify(cleanTags) } : {}),
          ...(data.notes !== undefined ? { notes: data.notes.trim() || null } : {}),
          updatedAt: now,
        })
        .where(eq(schema.contacts.id, existing.id));

      return { id: existing.id };
    }

    const id = `contact_${crypto.randomUUID()}`;
    await db.insert(schema.contacts).values({
      id,
      zernioAccountId: accountId,
      waPhone: normalizedPhone,
      displayName: data.displayName?.trim() || null,
      company: data.company?.trim() || null,
      email: data.email?.trim() || null,
      leadScore: clampedScore ?? 0,
      tagsJson: JSON.stringify(cleanTags ?? []),
      notes: data.notes?.trim() || null,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  });

export const createDealFn = createServerFn({ method: "POST" })
  .validator(
    (input: {
      contactId: string;
      title: string;
      stage?: DealStage;
      valueMinor?: number;
      currency?: string;
      notes?: string;
    }) => input,
  )
  .handler(async ({ data }): Promise<{ id: string }> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    const title = data.title.trim();
    if (!title) throw new Error("Deal title is required");
    if (!data.contactId.trim()) throw new Error("Contact is required");

    const id = `deal_${crypto.randomUUID()}`;
    await db.insert(schema.deals).values({
      id,
      contactId: data.contactId.trim(),
      title,
      stage: data.stage ?? "new",
      valueMinor:
        typeof data.valueMinor === "number" && Number.isFinite(data.valueMinor)
          ? Math.max(0, Math.round(data.valueMinor))
          : 0,
      currency: data.currency?.trim().toUpperCase() || "MYR",
      notes: data.notes?.trim() || null,
      updatedAt: Date.now(),
    });

    return { id };
  });

export const updateDealStageFn = createServerFn({ method: "POST" })
  .validator((input: { dealId: string; stage: DealStage }) => input)
  .handler(async ({ data }): Promise<{ ok: true }> => {
    await requireAdminRequest(getRequest(), env);
    const db = getDb(env.DB);

    await db
      .update(schema.deals)
      .set({
        stage: data.stage,
        updatedAt: Date.now(),
      })
      .where(eq(schema.deals.id, data.dealId));

    return { ok: true };
  });

export const uploadKbDocumentFn = createServerFn({ method: "POST" })
  .validator((input: { title: string; content: string; namespace?: string }) => input)
  .handler(
    async ({ data }): Promise<{ docId: string; status: KbDocumentRow["status"] }> => {
      await requireAdminRequest(getRequest(), env);
      const db = getDb(env.DB);

      const title = data.title.trim();
      const content = data.content.trim();
      if (!title) throw new Error("Document title is required");
      if (!content) throw new Error("Document content is required");

      const docId = `kb_${crypto.randomUUID()}`;
      const namespace = data.namespace?.trim() || "default";
      const r2Key = `kb/${namespace.replace(/[^A-Za-z0-9._-]/g, "_")}/${docId}.md`;

      await env.MEDIA_BUCKET.put(r2Key, content, {
        httpMetadata: { contentType: "text/markdown; charset=utf-8" },
      });

      await db.insert(schema.kbDocuments).values({
        id: docId,
        title,
        r2Key,
        namespace,
        chunkCount: 0,
        status: "queued",
        createdAt: Date.now(),
      });

      const effEnv = await resolveEffectiveEnv(env.DB, env);
      const job: KbIngestJob = { docId, r2Key, title, namespace };
      let queueSent = false;
      try {
        await env.KB_INGEST_QUEUE.send(job);
        queueSent = true;
      } catch (queueError) {
        console.warn("KB_INGEST_QUEUE.send failed; falling back to inline ingest:", queueError);
      }

      if (!queueSent || isLocalPublicUrl(effEnv.PUBLIC_APP_URL)) {
        try {
          await processKbIngestJob(job, effEnv);
        } catch (ingestError) {
          console.warn("Inline KB ingest reported error:", ingestError);
        }
      }

      const updated = await db.query.kbDocuments.findFirst({
        where: eq(schema.kbDocuments.id, docId),
      });

      return {
        docId,
        status: updated?.status ?? "queued",
      };
    },
  );

export const saveAgentProfileFn = createServerFn({ method: "POST" })
  .validator(
    (input: {
      systemPrompt: string;
      /** Ignored, like the other model fields. Models are saved with `saveModelRoutingFn`. */
      primaryProvider?: string;
      primaryModel?: string;
      fallbackProvider?: string;
      fallbackModel?: string;
      debounceMs: number;
      ragNamespace?: string;
      globalPaused: boolean;
      operatingMode?: OperatingMode;
      /** Required to start answering every customer, including after a pause. */
      confirmLive?: boolean;
      testPhones?: string[];
      handoverMessage?: string;
      quietHours?: number;
    }) => input,
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const request = getRequest();
    await requireAdminRequest(request, env);
    const existing = await ensureDefaultAgentProfile(env.DB);

    const requestedMode = data.operatingMode ?? existing.operatingMode;
    if (!schema.agentProfiles.operatingMode.enumValues.includes(requestedMode)) {
      throw new Error("Choose Off, Test or Live.");
    }
    if (data.testPhones !== undefined && !Array.isArray(data.testPhones)) {
      throw new Error("Test phone numbers must be a list.");
    }

    await updateConcierge(
      env,
      webhookOrigin(request),
      {
        systemPrompt: data.systemPrompt?.trim() || existing.systemPrompt,
        debounceMs: Number.isFinite(data.debounceMs)
          ? Math.min(15_000, Math.max(250, Math.round(data.debounceMs)))
          : existing.debounceMs,
        ragNamespace:
          data.ragNamespace === undefined
            ? existing.ragNamespace
            : data.ragNamespace.trim() || "default",
        operatingMode: data.globalPaused ? "off" : requestedMode,
        testPhones: data.testPhones,
        handoverMessage:
          typeof data.handoverMessage === "string" && data.handoverMessage.trim()
            ? data.handoverMessage.trim().slice(0, 1000)
            : existing.handoverMessage,
        quietHours:
          typeof data.quietHours === "number" && Number.isFinite(data.quietHours)
            ? Math.min(168, Math.max(0, Math.round(data.quietHours)))
            : existing.quietHours,
      },
      data.confirmLive === true,
    );
    return { ok: true };
  });

/** Changes only the models. The operating mode and every other setting stay as they are. */
export const saveModelRoutingFn = createServerFn({ method: "POST" })
  .validator(
    (input: {
      primaryProvider: string;
      primaryModel: string;
      fallbackProvider: string;
      fallbackModel: string;
    }) => input,
  )
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const request = getRequest();
    await requireAdminRequest(request, env);
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const models = {
      primaryProvider: text(data?.primaryProvider),
      primaryModel: text(data?.primaryModel),
      fallbackProvider: text(data?.fallbackProvider),
      fallbackModel: text(data?.fallbackModel),
    };
    assertKnownModel(env, models.primaryProvider, models.primaryModel);
    assertKnownModel(env, models.fallbackProvider, models.fallbackModel);
    await updateConcierge(env, webhookOrigin(request), models);
    return { ok: true };
  });

/** Turns automatic replies off for everyone. */
export const pauseAiFn = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ ok: true }> => {
    await requireAdminRequest(getRequest(), env);
    await pauseConcierge(env);
    return { ok: true };
  },
);

export const runPlaygroundSimulationFn = createServerFn({
  method: "POST",
  strict: { output: false },
})
  .validator(
    (
      input: PlaygroundRunRequest & {
        forkFromLive?: boolean;
        targetDoKey?: string;
        sandboxSessionKey?: string;
      },
    ) => input,
  )
  .handler(async ({ data }): Promise<PlaygroundRunResult> => {
    await requireAdminRequest(getRequest(), env);
    const effEnv = await resolveEffectiveEnv(env.DB, env);

    let seedHistory: Array<{ role: "user" | "assistant"; text: string }> | undefined;
    if (data.forkFromLive && data.targetDoKey?.trim()) {
      const targetDoKey = data.targetDoKey.trim();
      const colonIdx = targetDoKey.indexOf(":");
      const convId = colonIdx !== -1 ? targetDoKey.slice(colonIdx + 1) : targetDoKey;
      const liveAgent = env.CONVERSATION_AGENT.getByName(targetDoKey);
      seedHistory = await liveAgent.exportLiveHistory(convId || undefined);
    }

    const sessionSlug = (data.sandboxSessionKey?.trim() || "default")
      .replace(/[^A-Za-z0-9._-]/g, "-")
      .slice(0, 64);
    const sandboxAgent = env.CONVERSATION_AGENT.getByName(`playground:${sessionSlug}`);

    return (await sandboxAgent.runPlaygroundTest({
      message: data.message,
      systemPrompt: data.systemPrompt,
      provider: data.provider,
      modelId: data.modelId,
      ragNamespace: data.ragNamespace,
      simulatedWindowClosed: data.simulatedWindowClosed,
      conversationId: data.conversationId,
      contactId: data.contactId,
      accountId: data.accountId || effEnv.ZERNIO_DEFAULT_ACCOUNT_ID || undefined,
      seedHistory,
    })) as unknown as PlaygroundRunResult;
  });

export const getSettingsHubFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<SettingsHubData> => {
    const request = getRequest();
    await requireAdminRequest(request, env);

    const [profile, globalPausedRaw, credentials] = await Promise.all([
      ensureDefaultAgentProfile(env.DB),
      env.CACHE_KV.get("global:ai_paused"),
      getCredentialsStatus(env.DB, env),
    ]);

    const origin = getRequestOrigin(request, env);
    const webhookUrl = webhookUrlFor(credentials.publicWebhookBaseUrl, webhookOrigin(request));
    const mcpUrl = `${origin.replace(/\/+$/, "")}/mcp`;
    return {
      profile,
      globalPaused: globalPausedRaw === "true",
      credentials,
      webhookUrl,
      mcpUrl,
      usingDevPasscode: false,
    };
  },
);

export const saveCredentialsFn = createServerFn({ method: "POST" })
  .validator((input: Partial<Record<SecretKeyName, string | null>>) => input)
  .handler(
    async ({ data }): Promise<{ ok: true; credentials: CredentialsStatusSnapshot }> => {
      const request = getRequest();
      await requireAdminRequest(request, env);
      const known = Object.fromEntries(
        SECRET_KEY_NAMES.filter((keyName) => data?.[keyName] !== undefined).map((keyName) => [
          keyName,
          data[keyName],
        ]),
      );
      await saveCredentials(env, webhookOrigin(request), known);
      return { ok: true, credentials: await getCredentialsStatus(env.DB, env) };
    },
  );

export const listZernioNumbersFn = createServerFn({ method: "POST" })
  .validator((input: { apiKey?: string; includeSandbox?: boolean }) => input)
  .handler(
    async ({ data }): Promise<{ ok: boolean; accounts: ZernioAccount[]; error?: string }> => {
      await requireAdminRequest(getRequest(), env);
      const effEnv = await resolveEffectiveEnv(env.DB, env);
      const apiKey = data.apiKey?.trim() || effEnv.ZERNIO_API_KEY || "";

      try {
        const client = new ZernioWhatsAppClient(apiKey);
        const accounts = await client.listWhatsAppAccounts(Boolean(data.includeSandbox));
        return { ok: true, accounts };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not load WhatsApp numbers from Zernio.";
        return { ok: false, accounts: [], error: redactText(message, apiKey) };
      }
    },
  );

export const connectZernioNumberFn = createServerFn({ method: "POST" })
  .validator(
    (input: {
      accountId: string;
      accountName?: string;
      publicBaseUrl?: string;
      webhookSecret?: string;
    }) => input,
  )
  .handler(
    async ({
      data,
    }): Promise<{
      ok: boolean;
      action?: string;
      webhookUrl: string;
      webhookHealth: ZernioWebhookHealth;
      error?: string;
    }> => {
      const request = getRequest();
      await requireAdminRequest(request, env);

      const origin = webhookOrigin(request);
      if (!data.accountId?.trim()) {
        const { publicWebhookBaseUrl } = await getCredentialsStatus(env.DB, env);
        return {
          ok: false,
          webhookUrl: webhookUrlFor(publicWebhookBaseUrl, origin),
          webhookHealth: { ok: false, found: false, error: "Select a WhatsApp number first." },
          error: "Select a WhatsApp Business number before connecting.",
        };
      }

      const { connection, webhookUrl, health } = await connectWhatsAppNumber(env, origin, data);
      return connection.ok
        ? { ok: true, action: connection.action, webhookUrl, webhookHealth: health }
        : { ok: false, webhookUrl, webhookHealth: health, error: connection.error };
    },
  );

export const checkZernioWebhookHealthFn = createServerFn({ method: "POST" })
  .validator((input: { publicBaseUrl?: string }) => input)
  .handler(
    async ({
      data,
    }): Promise<ZernioWebhookHealth & { webhookUrl: string; verified: boolean }> => {
      const request = getRequest();
      await requireAdminRequest(request, env);
      const { health, verified, webhookUrl } = await checkWebhook(
        env,
        webhookOrigin(request),
        data?.publicBaseUrl?.trim(),
      );
      return { ...health, verified, webhookUrl };
    },
  );

export const testAiProviderKeyFn = createServerFn({ method: "POST" })
  .validator((input: { provider: string; apiKey?: string }) => input)
  .handler(async ({ data }): Promise<{ ok: boolean; message: string }> => {
    await requireAdminRequest(getRequest(), env);

    const provider = data.provider.trim().toLowerCase();
    const effEnv = await resolveEffectiveEnv(env.DB, env);

    if (provider === "cloudflare" || provider === "workers-ai") {
      const hasAi = Boolean((env as unknown as Record<string, unknown>).AI);
      if (!hasAi) {
        return {
          ok: false,
          message: "Cloudflare Workers AI binding is not available in this environment.",
        };
      }
      return {
        ok: true,
        message: isLocalPublicUrl(effEnv.PUBLIC_APP_URL)
          ? "Cloudflare Workers AI binding is configured (built-in when deployed to Cloudflare)."
          : "Cloudflare Workers AI binding is ready — no external API key needed.",
      };
    }

    const envKeyByProvider: Record<string, string | undefined> = {
      "opencode-go": effEnv.OPENCODE_API_KEY,
      opencode: effEnv.OPENCODE_API_KEY,
      openai: effEnv.OPENAI_API_KEY,
      anthropic: effEnv.ANTHROPIC_API_KEY,
      google: effEnv.GEMINI_API_KEY,
      gemini: effEnv.GEMINI_API_KEY,
    };

    const apiKey = data.apiKey?.trim() || envKeyByProvider[provider]?.trim() || "";
    if (isPlaceholderSecret(apiKey)) {
      return {
        ok: false,
        message: "No live API key found yet. Paste a real key (or save one first) and test again.",
      };
    }

    let checkUrl: string;
    let headers: Record<string, string>;
    let label: string;

    switch (provider) {
      case "openai":
        label = "OpenAI";
        checkUrl = "https://api.openai.com/v1/models";
        headers = { Authorization: `Bearer ${apiKey}` };
        break;
      case "anthropic":
        label = "Anthropic";
        checkUrl = "https://api.anthropic.com/v1/models";
        headers = {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        };
        break;
      case "google":
      case "gemini":
        label = "Google Gemini";
        checkUrl = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";
        headers = { "x-goog-api-key": apiKey };
        break;
      case "opencode-go":
      case "opencode":
        label = "OpenCode Go";
        checkUrl = "https://opencode.ai/inference/go/openai/v1/models";
        headers = { Authorization: `Bearer ${apiKey}` };
        break;
      default:
        return {
          ok: false,
          message: `Unsupported AI provider "${provider}".`,
        };
    }

    try {
      const response = await fetch(checkUrl, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(8_000),
      });
      await response.body?.cancel().catch(() => {});

      if (response.ok) {
        return {
          ok: true,
          message: `${label} key verified successfully!`,
        };
      }
      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          message: `${label} rejected this API key (HTTP ${response.status}). Double-check the key and try again.`,
        };
      }
      if (provider === "opencode-go" && (response.status === 404 || response.status === 405)) {
        return {
          ok: true,
          message:
            "OpenCode Go endpoint is reachable and key format looks valid. Try a sample reply in Test Replies to confirm model access.",
        };
      }
      return {
        ok: false,
        message: `${label} returned HTTP ${response.status}. Check your account status or key permissions.`,
      };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const isTimeout = /abort|timeout/i.test(raw);
      return {
        ok: false,
        message: isTimeout
          ? `${label} check timed out after 8 seconds. Please try again.`
          : `Could not reach ${label}: ${redactText(raw, apiKey).slice(0, 180)}`,
      };
    }
  });

/** Without `rotate`, an existing token is kept as it is, and `scope` says what it allows. */
export const generateMcpTokenFn = createServerFn({ method: "POST" })
  .validator((input: { rotate?: boolean; scope?: McpScope }) => input)
  .handler(
    async ({
      data,
    }): Promise<{
      token?: string;
      maskedPreview: string;
      configured: boolean;
      scope: McpScope | null;
      mcpUrl: string;
    }> => {
      const request = getRequest();
      await requireAdminRequest(request, env);
      const scope = data?.scope ?? "setup";
      if (scope !== "setup" && scope !== "full") {
        throw new Error("Choose setup or full access for the assistant.");
      }
      const result = await getOrCreateMcpToken(env.DB, env, {
        rotate: Boolean(data?.rotate),
        scope,
      });
      return { ...result, mcpUrl: `${getRequestOrigin(request, env)}/mcp` };
    },
  );

/** The assistant loses access on its next request. */
export const revokeMcpTokenFn = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ ok: true }> => {
    await requireAdminRequest(getRequest(), env);
    await saveWorkspaceSecret(env.DB, env, "MCP_BEARER_TOKEN", null);
    return { ok: true };
  },
);

export const getKbDocumentDetailFn = createServerFn({ method: "GET" })
  .validator((docId: string) => docId)
  .handler(
    async ({
      data: docId,
    }): Promise<{
      document: KbDocumentRow;
      rawContent: string;
      chunks: Array<{ chunkIdx: number; content: string }>;
    } | null> => {
      await requireAdminRequest(getRequest(), env);
      return getKbDocumentDetail(docId, env);
    },
  );

export const upsertKbDocumentFn = createServerFn({ method: "POST" })
  .validator(
    (input: { docId?: string; title: string; content: string; namespace?: string }) =>
      input,
  )
  .handler(
    async ({
      data,
    }): Promise<{
      docId: string;
      status: KbDocumentRow["status"];
      chunkCount: number;
      errorMessage: string | null;
    }> => {
      await requireAdminRequest(getRequest(), env);
      return upsertKbDocument(data, env);
    },
  );

export const deleteKbDocumentFn = createServerFn({ method: "POST" })
  .validator((input: { docId: string }) => input)
  .handler(async ({ data }): Promise<{ deleted: boolean }> => {
    await requireAdminRequest(getRequest(), env);
    return deleteKbDocument(data.docId, env);
  });

export const testKbSearchFn = createServerFn({ method: "POST" })
  .validator((input: { query: string; namespace?: string }) => input)
  .handler(
    async ({
      data,
    }): Promise<{
      results: Array<{
        id: string;
        title: string;
        text: string;
        score: number;
        source: "vectorize" | "d1";
      }>;
    }> => {
      await requireAdminRequest(getRequest(), env);

      const query = data.query.trim();
      if (!query) return { results: [] };

      const profile = await ensureDefaultAgentProfile(env.DB);
      const namespace = data.namespace?.trim() || profile.ragNamespace || "default";

      try {
        if (env.AI && env.KB_INDEX) {
          const embedded = await env.AI.run("@cf/baai/bge-m3", { text: [query] });
          const vector = "data" in embedded ? embedded.data?.[0] : undefined;
          if (vector) {
            const { matches } = await env.KB_INDEX.query(vector, {
              topK: 6,
              namespace,
              returnMetadata: "all",
            });
            const vectorResults = matches.flatMap(({ id, score, metadata }) =>
              typeof metadata?.content === "string"
                ? [
                    {
                      id,
                      title: String(metadata.title ?? "Knowledge Base"),
                      text: metadata.content,
                      score,
                      source: "vectorize" as const,
                    },
                  ]
                : [],
            );
            if (vectorResults.length > 0) {
              return { results: vectorResults };
            }
          }
        }
      } catch (error) {
        console.warn("Vectorize KB search unavailable; falling back to D1 keyword search:", error);
      }

      const d1Results = await searchKbChunksD1(env.DB, query, namespace, 6);
      return {
        results: d1Results.map((hit) => ({
          ...hit,
          source: "d1" as const,
        })),
      };
    },
  );
