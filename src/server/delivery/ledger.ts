import type { CompiledZernioBubble } from "../pi/whatsapp-format";
import type { InboundOrigin } from "./gate";
import type { InboundMessageItem } from "./inbound-store";
import type { SendResult } from "./zernio-send";

/** Longer than any webhook or queue redelivery, so a late duplicate is still recognized. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Zernio forgets idempotency keys after 24 hours. */
const KEY_LIFETIME_MS = 23 * 60 * 60 * 1000;

export type InboundEventState = "pending" | "claimed" | "handled" | "ineligible";
export type DraftOrigin = "model" | "handover";

export type InboundEvent = {
  event_id: string;
  conversation_id: string;
  account_id: string;
  source_account_id: string | null;
  contact_id: string | null;
  sender_phone: string | null;
  message_type: string;
  text_body: string;
  media_r2_key: string | null;
  received_at: number;
  state: InboundEventState;
  turn_id: string | null;
};

/** One reply to one burst of messages. `finalizing` means no further send is allowed. */
export type Turn = {
  turn_id: string;
  conversation_id: string;
  account_id: string;
  contact_id: string | null;
  state: "running" | "finalizing" | "done";
  /** Set when a person took over. */
  cancelled: number;
  attempts: number;
  primary_provider: string | null;
  primary_model: string | null;
  /** Set when the conversation must go to a person after this turn. */
  handoff_reason: string | null;
  created_at: number;
};

export type OutboxRow = {
  send_key: string;
  turn_id: string;
  ordinal: number;
  draft: number;
  origin: DraftOrigin;
  message_type: string;
  body_json: string;
  preview: string;
  model_label: string;
  is_primary: number;
  /** Set when the send was authorized by Test mode. */
  is_test: number;
  state: "planned" | "sending" | "sent" | "rejected" | "unknown" | "dropped";
  message_id: string | null;
  simulated: number;
  first_attempt_at: number | null;
  settled_at: number | null;
};

/**
 * The conversation's durable record of what was received, what is being answered and what was sent.
 * Every method is synchronous, so each one is atomic inside the Durable Object.
 */
export class DeliveryLedger {
  constructor(private readonly sql: SqlStorage) {}

  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS wa_inbound_events (
        event_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        source_account_id TEXT,
        contact_id TEXT,
        sender_phone TEXT,
        message_type TEXT NOT NULL,
        text_body TEXT NOT NULL,
        media_r2_key TEXT,
        received_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        turn_id TEXT
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS wa_turns (
        turn_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        contact_id TEXT,
        state TEXT NOT NULL,
        cancelled INTEGER NOT NULL DEFAULT 0,
        attempts INTEGER NOT NULL DEFAULT 0,
        primary_provider TEXT,
        primary_model TEXT,
        handoff_reason TEXT,
        created_at INTEGER NOT NULL
      )
    `);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS wa_outbox (
        send_key TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        draft INTEGER NOT NULL,
        origin TEXT NOT NULL,
        message_type TEXT NOT NULL,
        body_json TEXT NOT NULL,
        preview TEXT NOT NULL,
        model_label TEXT NOT NULL,
        is_primary INTEGER NOT NULL,
        is_test INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL,
        message_id TEXT,
        simulated INTEGER NOT NULL DEFAULT 0,
        first_attempt_at INTEGER,
        settled_at INTEGER
      )
    `);
    this.adoptLegacyBuffer();
  }

  /** Moves messages an older version buffered into the ledger, so an upgrade does not lose them. */
  private adoptLegacyBuffer(): void {
    const exists = this.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'inbound_burst_buffer'")
      .toArray();
    if (exists.length === 0) return;
    const rows = this.sql
      .exec<{
        event_id: string;
        conversation_id: string;
        account_id: string;
        message_type: string;
        text_body: string;
        media_r2_key: string | null;
        received_at: number;
      }>("SELECT * FROM inbound_burst_buffer ORDER BY id")
      .toArray();
    for (const row of rows) {
      this.addEvent(
        {
          eventId: row.event_id,
          conversationId: row.conversation_id,
          accountId: row.account_id,
          sourceAccountId: row.account_id,
          // Older versions stored other ids here when the sender was hidden, so it proves nothing.
          senderPhone: null,
          messageType: row.message_type,
          text: row.text_body,
          mediaR2Key: row.media_r2_key,
          receivedAt: row.received_at,
        },
        null,
        "pending",
      );
    }
    this.sql.exec("DROP TABLE inbound_burst_buffer");
  }

  event(eventId: string): InboundEvent | undefined {
    return this.sql
      .exec<InboundEvent>("SELECT * FROM wa_inbound_events WHERE event_id = ?", eventId)
      .toArray()[0];
  }

  addEvent(item: InboundMessageItem, contactId: string | null, state: InboundEventState): void {
    this.sql.exec(
      `INSERT OR IGNORE INTO wa_inbound_events
       (event_id, conversation_id, account_id, source_account_id, contact_id, sender_phone,
        message_type, text_body, media_r2_key, received_at, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      item.eventId,
      item.conversationId,
      item.accountId,
      item.sourceAccountId,
      contactId,
      item.senderPhone,
      item.messageType,
      state === "pending" ? item.text : "",
      item.mediaR2Key ?? null,
      item.receivedAt,
      state,
    );
  }

  pendingEvents(): InboundEvent[] {
    return this.sql
      .exec<InboundEvent>(
        "SELECT * FROM wa_inbound_events WHERE state = 'pending' ORDER BY received_at, rowid",
      )
      .toArray();
  }

  turnEvents(turnId: string): InboundEvent[] {
    return this.sql
      .exec<InboundEvent>(
        "SELECT * FROM wa_inbound_events WHERE turn_id = ? ORDER BY received_at, rowid",
        turnId,
      )
      .toArray();
  }

  markIneligible(events: InboundEvent[]): void {
    for (const { event_id } of events) {
      this.sql.exec(
        `UPDATE wa_inbound_events SET state = 'ineligible', text_body = ''
         WHERE event_id = ? AND state = 'pending'`,
        event_id,
      );
    }
  }

  /** Starts a turn for those of `events` that are still pending, or `undefined` when none are. */
  claim(events: InboundEvent[]): Turn | undefined {
    const pending = new Set(this.pendingEvents().map((event) => event.event_id));
    const claimed = events.filter((event) => pending.has(event.event_id));
    const last = claimed[claimed.length - 1];
    if (!last) return undefined;
    const turnId = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO wa_turns (turn_id, conversation_id, account_id, contact_id, state, created_at)
       VALUES (?, ?, ?, ?, 'running', ?)`,
      turnId,
      last.conversation_id,
      last.account_id,
      last.contact_id,
      Date.now(),
    );
    for (const { event_id } of claimed) {
      this.sql.exec(
        "UPDATE wa_inbound_events SET state = 'claimed', turn_id = ? WHERE event_id = ?",
        turnId,
        event_id,
      );
    }
    return this.turn(turnId);
  }

  turn(turnId: string): Turn | undefined {
    return this.sql
      .exec<Turn>("SELECT * FROM wa_turns WHERE turn_id = ?", turnId)
      .toArray()[0];
  }

  openTurn(): Turn | undefined {
    return this.sql
      .exec<Turn>("SELECT * FROM wa_turns WHERE state != 'done' ORDER BY created_at LIMIT 1")
      .toArray()[0];
  }

  isRunning(turnId: string): boolean {
    return this.turn(turnId)?.state === "running";
  }

  countAttempt(turnId: string): number {
    this.sql.exec("UPDATE wa_turns SET attempts = attempts + 1 WHERE turn_id = ?", turnId);
    return this.turn(turnId)?.attempts ?? 0;
  }

  setPrimaryModel(turnId: string, provider: string, model: string): void {
    this.sql.exec(
      "UPDATE wa_turns SET primary_provider = ?, primary_model = ? WHERE turn_id = ?",
      provider,
      model,
      turnId,
    );
  }

  /** The first reason wins: it is what started the handoff. */
  setHandoff(turnId: string, reason: string): void {
    this.sql.exec(
      `UPDATE wa_turns SET handoff_reason = coalesce(handoff_reason, ?)
       WHERE turn_id = ? AND cancelled = 0`,
      reason,
      turnId,
    );
  }

  /** Ends sending for a turn. What remains is recording its result in the inbox. */
  stopTurn(turnId: string): void {
    const now = Date.now();
    this.sql.exec(
      "UPDATE wa_turns SET state = 'finalizing' WHERE turn_id = ? AND state = 'running'",
      turnId,
    );
    this.sql.exec(
      "UPDATE wa_outbox SET state = 'dropped' WHERE turn_id = ? AND state = 'planned'",
      turnId,
    );
    this.sql.exec(
      `UPDATE wa_outbox SET state = 'unknown', settled_at = ?
       WHERE turn_id = ? AND state = 'sending'`,
      now,
      turnId,
    );
  }

  /** A person took over: nothing buffered, planned or being written may still be sent. */
  cancelAll(): void {
    this.markIneligible(this.pendingEvents());
    this.sql.exec("UPDATE wa_outbox SET state = 'dropped' WHERE state = 'planned'");
    this.sql.exec(
      `UPDATE wa_turns SET state = 'finalizing', cancelled = 1, handoff_reason = NULL
       WHERE state != 'done'`,
    );
  }

  complete(turnId: string): void {
    this.sql.exec("UPDATE wa_turns SET state = 'done' WHERE turn_id = ?", turnId);
    this.sql.exec(
      "UPDATE wa_inbound_events SET state = 'handled', text_body = '' WHERE turn_id = ?",
      turnId,
    );
    this.sql.exec("UPDATE wa_outbox SET body_json = '', preview = '' WHERE turn_id = ?", turnId);

    const cutoff = Date.now() - RETENTION_MS;
    this.sql.exec(
      `DELETE FROM wa_outbox WHERE turn_id IN
       (SELECT turn_id FROM wa_turns WHERE state = 'done' AND created_at < ?)`,
      cutoff,
    );
    this.sql.exec("DELETE FROM wa_turns WHERE state = 'done' AND created_at < ?", cutoff);
    this.sql.exec(
      `DELETE FROM wa_inbound_events
       WHERE state IN ('handled', 'ineligible') AND received_at < ?`,
      cutoff,
    );
  }

  outbox(turnId: string): OutboxRow[] {
    return this.sql
      .exec<OutboxRow>("SELECT * FROM wa_outbox WHERE turn_id = ? ORDER BY ordinal", turnId)
      .toArray();
  }

  /** Stores a draft before any of it is sent. Repeating the turn's latest draft adds nothing. */
  planDraft(
    turnId: string,
    bubbles: CompiledZernioBubble[],
    meta: { origin: DraftOrigin; modelLabel: string; isPrimary: boolean },
  ): number {
    const rows = this.outbox(turnId);
    const latest = rows[rows.length - 1]?.draft ?? 0;
    const bodies = bubbles.map((bubble) => JSON.stringify(bubble.body));
    const latestRows = rows.filter((row) => row.draft === latest);
    if (
      latestRows.length === bodies.length &&
      latestRows.every((row, index) => row.state === "sent" && row.body_json === bodies[index])
    ) {
      return latest;
    }

    bubbles.forEach((bubble, index) => {
      const ordinal = rows.length + index;
      this.sql.exec(
        `INSERT INTO wa_outbox
         (send_key, turn_id, ordinal, draft, origin, message_type, body_json, preview,
          model_label, is_primary, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned')`,
        `wa-${turnId}-${ordinal}`,
        turnId,
        ordinal,
        latest + 1,
        meta.origin,
        bubble.messageType,
        bodies[index],
        bubble.preview,
        meta.modelLabel,
        meta.isPrimary ? 1 : 0,
      );
    });
    return latest + 1;
  }

  nextUnsent(turnId: string): OutboxRow | undefined {
    return this.outbox(turnId).find((row) => row.state === "planned" || row.state === "sending");
  }

  /** Marks a row as possibly delivered from here on. `false` when it may no longer be sent. */
  beginAttempt(sendKey: string, isTest: boolean): boolean {
    const row = this.sql
      .exec<OutboxRow>("SELECT * FROM wa_outbox WHERE send_key = ?", sendKey)
      .toArray()[0];
    if (!row || !this.isRunning(row.turn_id)) return false;
    if (row.state !== "planned" && row.state !== "sending") return false;
    const now = Date.now();
    if (row.first_attempt_at !== null && now - row.first_attempt_at > KEY_LIFETIME_MS) return false;
    this.sql.exec(
      `UPDATE wa_outbox SET state = 'sending', is_test = ?,
       first_attempt_at = coalesce(first_attempt_at, ?) WHERE send_key = ?`,
      isTest ? 1 : 0,
      now,
      sendKey,
    );
    return true;
  }

  /** Records what a send came to. A `lost` send stays open, to be repeated with the same key. */
  settle(sendKey: string, result: SendResult): void {
    if (result.kind === "lost") return;
    if (result.kind === "sent") {
      this.sql.exec(
        `UPDATE wa_outbox SET state = 'sent', message_id = ?, simulated = ?, settled_at = ?
         WHERE send_key = ?`,
        result.messageId,
        result.simulated ? 1 : 0,
        Date.now(),
        sendKey,
      );
      return;
    }
    const row = this.sql
      .exec<OutboxRow>("SELECT * FROM wa_outbox WHERE send_key = ?", sendKey)
      .toArray()[0];
    if (!row) return;
    let state: OutboxRow["state"];
    if (result.kind === "blocked") state = row.first_attempt_at === null ? "dropped" : "unknown";
    else state = result.kind;
    this.sql.exec(
      "UPDATE wa_outbox SET state = ?, settled_at = ? WHERE send_key = ?",
      state,
      Date.now(),
      sendKey,
    );
    // The rest of a message that broke off would make no sense on its own.
    this.sql.exec(
      "UPDATE wa_outbox SET state = 'dropped' WHERE turn_id = ? AND draft = ? AND state = 'planned'",
      row.turn_id,
      row.draft,
    );
  }
}

export function originsOf(events: InboundEvent[]): InboundOrigin[] {
  return events.map((event) => ({
    senderPhone: event.sender_phone,
    sourceAccountId: event.source_account_id,
  }));
}
