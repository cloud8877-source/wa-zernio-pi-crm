import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import * as schema from "../../db/schema";

const MAX_ID_LENGTH = 64;

export interface WindowWorkflowPayload {
  conversationId: string;
  contactId: string;
  /** Epoch milliseconds, on the same clock as `contacts.lastInboundAt`. */
  inboundTimestamp: number;
}

/** Same input, same id, so a redelivered webhook cannot start a second workflow. */
export function makeWindowWorkflowId(conversationId: string, inboundTimestamp: number): string {
  const safeId = conversationId.replace(/[^A-Za-z0-9_-]/g, "-");
  const time = Math.trunc(inboundTimestamp).toString(36);
  const id = `wf-${safeId}-${time}`;
  if (safeId === conversationId && id.length <= MAX_ID_LENGTH) return id;

  // Sanitizing or truncating can make two conversations look alike; the hash keeps them apart.
  const suffix = `-${hash(`${conversationId}|${inboundTimestamp}`)}-${time.slice(0, 11)}`;
  return `wf-${safeId}`.slice(0, MAX_ID_LENGTH - suffix.length) + suffix;
}

/** 64-bit FNV-1a in base36, at most 13 characters. */
function hash(text: string): string {
  let value = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    value = BigInt.asUintN(64, (value ^ BigInt(byte)) * 0x100000001b3n);
  }
  return value.toString(36);
}

/** Flags a conversation one hour before WhatsApp's 24-hour reply window closes. */
export class WindowFollowupWorkflow extends WorkflowEntrypoint<Env, WindowWorkflowPayload> {
  async run(event: Readonly<WorkflowEvent<WindowWorkflowPayload>>, step: WorkflowStep) {
    await step.sleep("wait-23-hours", "23 hours");

    return step.do("flag-if-window-expiring", async () => {
      const { contactId, conversationId, inboundTimestamp } = event.payload;
      const db = getDb(this.env.DB);
      const [contact, conv] = await Promise.all([
        db.query.contacts.findFirst({ where: eq(schema.contacts.id, contactId) }),
        db.query.conversations.findFirst({ where: eq(schema.conversations.id, conversationId) }),
      ]);
      if (!contact || !conv || conv.status === "resolved") return "skipped";
      if ((contact.lastInboundAt ?? 0) > inboundTimestamp) return "window-already-refreshed";

      await db
        .update(schema.conversations)
        .set({ windowExpiringFlag: true })
        .where(eq(schema.conversations.id, conversationId));
      return "flagged-expiring";
    });
  }
}
