import { DurableObject } from "cloudflare:workers";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { PiHarness, type PiModel } from "agents/harness/pi";
import { Lifecycle, type LifecycleJobContext, type LifecycleJobOutcome } from "agents/lifecycle";
import { asc, eq } from "drizzle-orm";
import { ensureDefaultAgentProfile, getDb } from "../../db/client";
import * as schema from "../../db/schema";
import { type GateState, quietHoursElapsed, replyDenial } from "../delivery/gate";
import {
  type InboundMessageItem,
  markPendingHuman,
  recordInbound,
} from "../delivery/inbound-store";
import {
  DeliveryLedger,
  type DraftOrigin,
  type InboundEvent,
  originsOf,
  type Turn,
} from "../delivery/ledger";
import { isZernioOfflineKey, postToZernio, sendZernioMessage } from "../delivery/zernio-send";
import {
  buildWhatsAppCrmExtension,
  type LiveDelivery,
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

export type { InboundMessageItem };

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

const FLUSH_JOB_ID = "wa-burst-flush";
const MAX_BURST_DELAY_MS = 10_000;
/** Runs of one turn, counting those cut short by a crash or an outage, before a person takes over. */
const MAX_TURN_ATTEMPTS = 5;
const MAX_FINALIZE_ATTEMPTS = 100;
const MODEL_TIMEOUT_MS = 4 * 60_000;
/** Above the longest turn: two model runs plus sending. */
const FLUSH_HUNG_TIMEOUT_SECONDS = 15 * 60;
const DEFAULT_HANDOVER_MESSAGE =
  "Thanks for your message! A team member will reply to you here shortly.";

/** Read by the setup checklist as proof that the selected model answered a real test message. */
const LAST_TEST_KEY = "setup:last_test";

const NO_ANSWER_REASON = "The AI could not answer this message";
const NOT_SENT_REASON = "The AI reply could not be sent";
const PARTLY_SENT_REASON = "Only part of the AI reply was sent";
const UNCONFIRMED_REASON =
  "Delivery of the AI reply could not be confirmed. Check WhatsApp before replying";

function retryDelayMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 5 * 60_000);
}

/** `resolveModel` quietly answers with a default when the wanted model does not exist. */
function isExactModel(resolved: PiModel, provider: string, modelId: string): boolean {
  if (resolved.id !== modelId.trim()) return false;
  const wanted = provider.trim().toLowerCase();
  return (
    resolved.provider === wanted ||
    ["cloudflare", "workers-ai", "cloudflare-workers-ai"].includes(wanted)
  );
}

export class ConversationAgent extends DurableObject<Env> {
  private readonly lifecycle: Lifecycle<Env>;
  private readonly harness: PiHarness;
  private readonly ledger: DeliveryLedger;
  private readonly crmExtension: ReturnType<typeof buildWhatsAppCrmExtension>;
  private effectiveEnv: Env;
  private liveScope: TurnExecutionScope | undefined;
  private flushing = false;
  private flushFailures = 0;
  private enqueueTail: Promise<unknown> = Promise.resolve();
  private deliverTail: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.effectiveEnv = env;
    this.ledger = new DeliveryLedger(ctx.storage.sql);
    this.crmExtension = buildWhatsAppCrmExtension(env, {
      currentScope: () => this.liveScope,
      deliver: (scope, bubbles) => this.deliverDraft(scope, bubbles, "model"),
      noteEscalation: (scope, reason) => {
        if (scope.turnId) this.ledger.setHandoff(scope.turnId, reason);
      },
    });

    this.harness = new PiHarness({
      harness: async ({ storage, context, instrument }) => {
        const registry = createRegistry();
        registry.install(this.crmExtension);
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
    this.ledger.init();
    if (this.ledger.openTurn() || this.ledger.pendingEvents().length > 0) {
      await this.ensureFlushJob();
    }
  }

  private async sendZernioTyping(
    apiKey: string,
    conversationId: string,
    accountId: string,
  ): Promise<void> {
    if (isZernioOfflineKey(apiKey)) return;
    try {
      const body = JSON.stringify({ accountId });
      const response = await postToZernio(apiKey, conversationId, "typing", body);
      await response.body?.cancel();
    } catch {
      // Typing indicators are best-effort; never fail a turn over them.
    }
  }

  private async scheduleFlush(time: number): Promise<void> {
    await this.lifecycle.jobs.push({
      id: FLUSH_JOB_ID,
      fn: "flushInboundBurst",
      time,
      singleflight: true,
      hungTimeoutSeconds: FLUSH_HUNG_TIMEOUT_SECONDS,
    });
  }

  private async ensureFlushJob(): Promise<void> {
    if (!this.lifecycle.jobs.get(FLUSH_JOB_ID)) await this.scheduleFlush(Date.now() + 250);
  }

  /** Reads everything that decides whether a reply is allowed. D1 is what makes Off immediate. */
  private async loadGate(conversationId: string): Promise<GateState> {
    const [effEnv, globalPaused, conversation, profile] = await Promise.all([
      resolveEffectiveEnv(this.env.DB, this.env),
      this.env.CACHE_KV.get("global:ai_paused"),
      getDb(this.env.DB).query.conversations.findFirst({
        where: eq(schema.conversations.id, conversationId),
      }),
      ensureDefaultAgentProfile(this.env.DB),
    ]);
    this.effectiveEnv = effEnv;
    return {
      globalPaused: globalPaused === "true",
      profile,
      conversation,
      configuredAccountId: effEnv.ZERNIO_DEFAULT_ACCOUNT_ID,
    };
  }

  /**
   * Accepts one inbound message. Safe to repeat after any failure: the ledger row is written only
   * once the inbox has the message, and a message in the ledger is never answered a second time.
   */
  async enqueueInbound(
    item: InboundMessageItem,
  ): Promise<{ contactId: string | null; receivedAt: number }> {
    const run = this.enqueueTail.then(() => this.acceptInbound(item));
    this.enqueueTail = run.catch(() => {});
    return run;
  }

  private async acceptInbound(
    item: InboundMessageItem,
  ): Promise<{ contactId: string | null; receivedAt: number }> {
    await this.lifecycle.start();

    const known = this.ledger.event(item.eventId);
    if (known) {
      if (known.state === "pending") await this.ensureFlushJob();
      return { contactId: known.contact_id, receivedAt: known.received_at };
    }

    const gate = await this.loadGate(item.conversationId);
    const { conversation, profile } = gate;
    let denial = replyDenial(gate, [item]);
    if (
      denial === "conversation_paused" &&
      conversation &&
      quietHoursElapsed(conversation, profile.quietHours, Date.now())
    ) {
      // Before the message is recorded, because recording it restarts the quiet period.
      await getDb(this.env.DB)
        .update(schema.conversations)
        .set({ aiPaused: false, status: "open", pausedReason: null, updatedAt: Date.now() })
        .where(eq(schema.conversations.id, conversation.id));
      denial = null;
    }

    const { contactId } = await recordInbound(this.env.DB, item, profile);
    this.ledger.addEvent(item, contactId, denial ? "ineligible" : "pending");
    if (!denial) {
      const oldest = this.ledger.pendingEvents()[0]?.received_at ?? item.receivedAt;
      const debounceMs = Math.max(250, profile.debounceMs || 2500);
      await this.scheduleFlush(Math.min(Date.now() + debounceMs, oldest + MAX_BURST_DELAY_MS));
    }
    return { contactId, receivedAt: item.receivedAt };
  }

  async handleHumanTakeover(conversationId: string, reason = "human_takeover"): Promise<void> {
    await this.lifecycle.start();
    // First and synchronous, so that a reply being written cannot be sent from here on.
    this.ledger.cancelAll();

    await getDb(this.env.DB)
      .update(schema.conversations)
      .set({
        aiPaused: true,
        status: "pending_human",
        pausedReason: reason,
        updatedAt: Date.now(),
      })
      .where(eq(schema.conversations.id, conversationId));
    await this.harness.abort().catch(() => {});
    if (this.ledger.openTurn()) await this.ensureFlushJob();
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
    const replyKey = `wa-manual-${crypto.randomUUID()}`;

    for (const [index, bubble] of compiled.payloads.entries()) {
      const result = await sendZernioMessage({
        apiKey: effEnv.ZERNIO_API_KEY,
        conversationId,
        bodyJson: JSON.stringify(bubble.body),
        idempotencyKey: `${replyKey}-${index}`,
      });
      if (result.kind !== "sent") {
        throw new Error("detail" in result ? result.detail : "Zernio send stopped");
      }
      const msgId = result.messageId;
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

  /** Never throws: Lifecycle drops a host job whose attempts all threw, and its messages with it. */
  async onJob({ job }: LifecycleJobContext): Promise<LifecycleJobOutcome | void> {
    if (job.fn !== "flushInboundBurst") return;
    // A push during a long flush makes the job due again while the first run is still sending.
    if (this.flushing) return { rescheduleAt: Date.now() + 1_000 };
    this.flushing = true;
    try {
      const rescheduleAt = await this.flush();
      this.flushFailures = 0;
      return rescheduleAt === undefined ? undefined : { rescheduleAt };
    } catch (error) {
      console.error(
        "WhatsApp reply postponed:",
        error instanceof Error ? error.message : "unknown error",
      );
      return { rescheduleAt: Date.now() + retryDelayMs(++this.flushFailures) };
    } finally {
      this.flushing = false;
      this.liveScope = undefined;
    }
  }

  /** Works through what is open. Returns when to come back, if something has to be retried. */
  private async flush(): Promise<number | undefined> {
    for (;;) {
      let turn = this.ledger.openTurn();
      if (!turn) {
        const pending = this.ledger.pendingEvents();
        if (pending.length === 0) return undefined;
        // Messages that arrived meanwhile have their own, later job and may still be followed by more.
        if ((this.lifecycle.jobs.get(FLUSH_JOB_ID)?.time ?? 0) > Date.now()) return undefined;

        const gate = await this.loadGate(pending[0].conversation_id);
        if (replyDenial(gate, originsOf(pending))) {
          this.ledger.markIneligible(pending);
          continue;
        }
        turn = this.ledger.claim(pending);
        if (!turn) continue;
      }

      const attempts = this.ledger.countAttempt(turn.turn_id);
      if (turn.state === "running") {
        const isLastAttempt = attempts >= MAX_TURN_ATTEMPTS;
        if (this.ledger.outbox(turn.turn_id).length > 0) {
          // Something was already written for the customer. Finish sending it; never write another.
          await this.harness.abort().catch(() => {});
          if (attempts <= MAX_TURN_ATTEMPTS) await this.drainOutbox(turn.turn_id);
        } else if (attempts > MAX_TURN_ATTEMPTS) {
          this.ledger.setHandoff(turn.turn_id, NO_ANSWER_REASON);
        } else {
          await this.answer(turn, attempts);
        }
        if (this.ledger.nextUnsent(turn.turn_id) && !isLastAttempt) {
          return Date.now() + retryDelayMs(attempts);
        }
        this.concludeTurn(turn.turn_id);
      }
      await this.finalizeTurn(turn.turn_id, attempts);
    }
  }

  private async answer(turn: Turn, attempt: number): Promise<void> {
    const events = this.ledger.turnEvents(turn.turn_id);
    const last = events[events.length - 1];
    const gate = await this.loadGate(turn.conversation_id);
    if (!last || replyDenial(gate, originsOf(events))) {
      this.ledger.stopTurn(turn.turn_id);
      return;
    }
    const { profile } = gate;
    const effEnv = this.effectiveEnv;
    this.ledger.setPrimaryModel(turn.turn_id, profile.primaryProvider, profile.primaryModel);

    // An earlier run cut off by a crash may still be going in Pi's own store.
    if (attempt > 1) await this.harness.abort().catch(() => {});
    await this.sendZernioTyping(effEnv.ZERNIO_API_KEY, turn.conversation_id, turn.account_id);

    const message = events
      .map((event) => {
        const text = event.text_body.trim();
        const media = event.media_r2_key ? `[attachment: ${event.media_r2_key}]` : "";
        return [text, media].filter(Boolean).join(" ") || `[${event.message_type}]`;
      })
      .join("\n");

    const modelCollection = buildModelCollection(effEnv);
    const primaryModel = modelCollection.resolveModel(
      profile.primaryProvider,
      profile.primaryModel,
    );
    const fallbackModel = modelCollection.resolveModel(
      profile.fallbackProvider,
      profile.fallbackModel,
    );

    const scope: TurnExecutionScope = {
      systemPrompt: profile.systemPrompt,
      mode: "live",
      conversationId: turn.conversation_id,
      contactId: turn.contact_id ?? gate.conversation?.contactId ?? "",
      zernioAccountId: turn.account_id,
      lastInboundAt: last.received_at,
      ragNamespace: profile.ragNamespace || "default",
      activeModelLabel: `${primaryModel.provider}/${primaryModel.id}`,
      sentPayloads: [],
      sandboxDiffs: [],
      toolTraces: [],
      turnId: turn.turn_id,
      isPrimaryModel: isExactModel(primaryModel, profile.primaryProvider, profile.primaryModel),
    };
    this.liveScope = scope;

    // Once anything was written for the customer, a second model must not write something else.
    const mayStillAnswer = () =>
      this.ledger.isRunning(turn.turn_id) && this.ledger.outbox(turn.turn_id).length === 0;

    const operationId = `turn-${turn.turn_id}-${attempt}`;
    let answer = await this.askModel(scope, primaryModel, message, operationId);

    const fallbackDiffers =
      fallbackModel.provider !== primaryModel.provider || fallbackModel.id !== primaryModel.id;
    const escalated = () => Boolean(this.ledger.turn(turn.turn_id)?.handoff_reason);
    if (answer === undefined && fallbackDiffers && mayStillAnswer() && !escalated()) {
      scope.activeModelLabel = `${fallbackModel.provider}/${fallbackModel.id}`;
      scope.isPrimaryModel = false;
      answer = await this.askModel(scope, fallbackModel, message, `${operationId}-fallback`);
    }
    if (!mayStillAnswer()) return;

    const text = escalated()
      ? profile.handoverMessage?.trim() || DEFAULT_HANDOVER_MESSAGE
      : answer;
    if (!text) return;
    const compiled = compileWhatsAppPayloads(
      turn.account_id,
      { mode: "text", text },
      scope.lastInboundAt,
    );
    await this.deliverDraft(scope, compiled.payloads, escalated() ? "handover" : "model");
  }

  /** The model's closing text, or `undefined` when it failed to finish. */
  private async askModel(
    scope: TurnExecutionScope,
    model: PiModel,
    message: string,
    operationId: string,
  ): Promise<string | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Model run timed out")), MODEL_TIMEOUT_MS);
    });
    try {
      const run = turnScopeStorage.run(scope, async () => {
        const { session } = await this.harness.root();
        await session.setModel(model);
        return this.harness.prompt(message, { operationId });
      });
      run.catch(() => {});
      const result = await Promise.race([run, timeout]);
      if (result.status === "done") return result.text?.trim() ?? "";
      console.warn(`Model ${scope.activeModelLabel} did not answer (${result.reason})`);
    } catch (error) {
      console.warn(
        `Model ${scope.activeModelLabel} failed (${error instanceof Error ? error.name : "error"})`,
      );
      await this.harness.abort().catch(() => {});
    } finally {
      clearTimeout(timer);
    }
    return undefined;
  }

  /** Every live reply goes through here: tool calls, plain answers and the handover message. */
  private deliverDraft(
    scope: TurnExecutionScope,
    bubbles: CompiledZernioBubble[],
    origin: DraftOrigin,
  ): Promise<LiveDelivery> {
    const run = this.deliverTail.then(async (): Promise<LiveDelivery> => {
      const { turnId } = scope;
      if (!turnId || !this.ledger.isRunning(turnId)) {
        return { status: "stopped", detail: "The conversation is no longer automated" };
      }
      if (bubbles.length === 0) return { status: "rejected", detail: "The message was empty" };
      if (this.ledger.outbox(turnId).some((row) => ["sending", "unknown"].includes(row.state))) {
        return { status: "unconfirmed", detail: "An earlier reply is still unconfirmed" };
      }

      const draft = this.ledger.planDraft(turnId, bubbles, {
        origin,
        modelLabel: scope.activeModelLabel,
        isPrimary: scope.isPrimaryModel === true,
      });
      let detail = "";
      try {
        detail = (await this.drainOutbox(turnId)) ?? "";
      } catch {
        // The draft is stored, so the flush sends it once D1 and KV can be read again.
        return { status: "unconfirmed", detail: "Sending is postponed" };
      }

      const rows = this.ledger.outbox(turnId).filter((row) => row.draft === draft);
      if (rows.every((row) => row.state === "sent")) {
        return { status: "sent", messageIds: rows.map((row) => row.message_id ?? row.send_key) };
      }
      if (rows.some((row) => row.state === "sending" || row.state === "unknown")) {
        return { status: "unconfirmed", detail: detail || "Delivery could not be confirmed" };
      }
      // Correcting a message that was already half sent would repeat its first half.
      return rows.some((row) => row.state === "rejected") && rows[0]?.state === "rejected"
        ? { status: "rejected", detail }
        : { status: "stopped", detail: detail || "Automatic replies are no longer allowed here" };
    });
    this.deliverTail = run.catch(() => {});
    return run;
  }

  /** Sends what is planned, in order. Stops at the first message without a clear result. */
  private async drainOutbox(turnId: string): Promise<string | undefined> {
    let detail: string | undefined;
    for (let row = this.ledger.nextUnsent(turnId); row; row = this.ledger.nextUnsent(turnId)) {
      const { send_key, body_json, state } = row;
      const turn = this.ledger.turn(turnId);
      if (!turn) return detail;
      const origins = originsOf(this.ledger.turnEvents(turnId));

      const result = await sendZernioMessage({
        apiKey: (await resolveEffectiveEnv(this.env.DB, this.env)).ZERNIO_API_KEY,
        conversationId: turn.conversation_id,
        bodyJson: body_json,
        idempotencyKey: send_key,
        mayAlreadyBeSent: state === "sending",
        beforeAttempt: async () => {
          const gate = await this.loadGate(turn.conversation_id);
          // The model's own handoff pauses the conversation, yet its closing message must go out.
          // A person's takeover also ends the turn, which `beginAttempt` checks.
          const ignoreConversationPause = Boolean(this.ledger.turn(turnId)?.handoff_reason);
          if (replyDenial(gate, origins, { ignoreConversationPause })) return false;
          return this.ledger.beginAttempt(send_key, gate.profile.operatingMode === "test");
        },
      });
      this.ledger.settle(send_key, result);
      if ("detail" in result) detail = result.detail;
      if (result.kind !== "sent") return detail;
    }
    return detail;
  }

  /** Decides whether the customer was answered, and hands the conversation to a person if not. */
  private concludeTurn(turnId: string): void {
    const wasRunning = this.ledger.isRunning(turnId);
    const leftUnsent = this.ledger.nextUnsent(turnId)?.state === "planned";
    this.ledger.stopTurn(turnId);
    const rows = this.ledger.outbox(turnId);
    if (rows.some((row) => row.state === "unknown")) {
      this.ledger.setHandoff(turnId, UNCONFIRMED_REASON);
      return;
    }
    // Stopped before anything was written: automatic replies were turned off for this customer.
    if (!wasRunning && rows.length === 0) return;

    const lastDraft = rows[rows.length - 1]?.draft;
    const closing = rows.filter((row) => row.draft === lastDraft);
    if (closing.length === 0) {
      this.ledger.setHandoff(turnId, NO_ANSWER_REASON);
    } else if (!closing.every((row) => row.state === "sent")) {
      if (rows.some((row) => row.state === "sent")) {
        this.ledger.setHandoff(turnId, PARTLY_SENT_REASON);
      } else if (leftUnsent || closing.some((row) => row.state === "rejected")) {
        this.ledger.setHandoff(turnId, NOT_SENT_REASON);
      }
    }
  }

  /** Records the turn's result in the inbox. Repeatable, because it is retried until D1 accepts it. */
  private async finalizeTurn(turnId: string, attempts: number): Promise<void> {
    this.ledger.stopTurn(turnId);
    const turn = this.ledger.turn(turnId);
    if (!turn) return;
    const rows = this.ledger.outbox(turnId);
    const visible = rows.filter(
      (row) =>
        row.state === "sent" ||
        row.state === "unknown" ||
        (row.state === "rejected" && turn.handoff_reason !== null),
    );

    try {
      const db = getDb(this.env.DB);
      for (const row of visible) {
        await db
          .insert(schema.messagesIndex)
          .values({
            id: row.message_id ?? row.send_key,
            conversationId: turn.conversation_id,
            direction: "out_ai",
            messageType: row.message_type,
            bodyPreview: row.preview,
            compiledPayloadJson: row.body_json,
            deliveryStatus:
              row.state === "sent" ? "sent" : row.state === "unknown" ? "queued" : "failed",
            modelUsed: row.model_label,
            createdAt: row.settled_at ?? Date.now(),
          })
          .onConflictDoNothing();
      }
      const lastSent = rows.filter((row) => row.state === "sent").at(-1);
      await db
        .update(schema.conversations)
        .set({
          ...(turn.primary_provider && turn.primary_model
            ? { activeProvider: turn.primary_provider, activeModel: turn.primary_model }
            : {}),
          ...(lastSent ? { lastMessagePreview: lastSent.preview } : {}),
          updatedAt: Date.now(),
        })
        .where(eq(schema.conversations.id, turn.conversation_id));
      if (turn.handoff_reason) {
        await markPendingHuman(this.env.DB, turn.conversation_id, turn.handoff_reason);
      }
    } catch (error) {
      if (attempts < MAX_FINALIZE_ATTEMPTS) throw error;
      console.error(`WhatsApp turn ${turnId} could not be recorded in the inbox`);
    }

    await this.recordTestReceipt(turn);
    this.ledger.complete(turnId);
  }

  /** Only a real reply by the selected model to an allowed test number counts as a passed test. */
  private async recordTestReceipt(turn: Turn): Promise<void> {
    const rows = this.ledger.outbox(turn.turn_id);
    const sent = rows.filter((row) => row.state === "sent");
    const events: InboundEvent[] = this.ledger.turnEvents(turn.turn_id);
    const last = events[events.length - 1];
    const repliedAt = sent[sent.length - 1]?.settled_at;
    const lastDraft = rows[rows.length - 1]?.draft;
    const passed =
      !turn.cancelled &&
      sent.some((row) => row.origin === "model") &&
      sent.every((row) => row.is_primary === 1 && row.is_test === 1 && row.simulated === 0) &&
      rows.every((row) => row.state === "sent" || (row.state === "rejected" && row.draft !== lastDraft));
    if (!passed || !last?.sender_phone || !repliedAt) return;
    if (!turn.primary_provider || !turn.primary_model) return;

    try {
      await this.env.CACHE_KV.put(
        LAST_TEST_KEY,
        JSON.stringify({
          accountId: turn.account_id,
          phone: last.sender_phone,
          provider: turn.primary_provider,
          model: turn.primary_model,
          receivedAt: last.received_at,
          repliedAt,
        }),
      );
    } catch {
      console.warn("The test result could not be saved; send another test message to record it.");
    }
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
