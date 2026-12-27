import { and, eq, notExists, sql } from "drizzle-orm";
import { type AgentProfile, getDb } from "../../db/client";
import * as schema from "../../db/schema";

export interface InboundMessageItem {
  eventId: string;
  conversationId: string;
  accountId: string;
  /** The account named by the event itself, before any default is applied. */
  sourceAccountId: string | null;
  /** The provider's sender digits, or `null` when it did not give a phone number. */
  senderPhone: string | null;
  displayName?: string | null;
  messageType: string;
  text: string;
  mediaR2Key?: string | null;
  receivedAt: number;
}

/**
 * Records an inbound message in the inbox. Safe to repeat: the unread count and preview change only
 * in the same transaction that first stores the message.
 */
export async function recordInbound(
  d1: D1Database,
  item: InboundMessageItem,
  profile: AgentProfile,
): Promise<{ contactId: string }> {
  const db = getDb(d1);
  const now = item.receivedAt;
  // A storage key only. A hidden sender still needs a contact row, but never counts as a phone.
  const contactKey = item.senderPhone || item.conversationId;
  const byKey = and(
    eq(schema.contacts.zernioAccountId, item.accountId),
    eq(schema.contacts.waPhone, contactKey),
  );

  await db
    .insert(schema.contacts)
    .values({
      id: `contact_${crypto.randomUUID()}`,
      zernioAccountId: item.accountId,
      waPhone: contactKey,
      displayName: item.displayName ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const contact = await db.query.contacts.findFirst({ where: byKey });
  if (!contact) throw new Error("Contact could not be stored");

  const preview = (item.text || `[${item.messageType}]`).trim().slice(0, 160);
  const isNewMessage = notExists(
    db
      .select({ id: schema.messagesIndex.id })
      .from(schema.messagesIndex)
      .where(eq(schema.messagesIndex.id, item.eventId)),
  );

  await db.batch([
    db
      .update(schema.contacts)
      .set({
        ...(item.displayName ? { displayName: item.displayName } : {}),
        lastInboundAt: sql`max(coalesce(${schema.contacts.lastInboundAt}, 0), ${now})`,
        updatedAt: sql`max(${schema.contacts.updatedAt}, ${now})`,
      })
      .where(and(eq(schema.contacts.id, contact.id), isNewMessage)),
    db
      .insert(schema.conversations)
      .values({
        id: item.conversationId,
        contactId: contact.id,
        zernioAccountId: item.accountId,
        activeProvider: profile.primaryProvider,
        activeModel: profile.primaryModel,
        updatedAt: now,
      })
      .onConflictDoNothing(),
    db
      .update(schema.conversations)
      .set({
        unreadCount: sql`${schema.conversations.unreadCount} + 1`,
        lastMessagePreview: preview,
        windowExpiringFlag: false,
        updatedAt: sql`max(${schema.conversations.updatedAt}, ${now})`,
      })
      .where(and(eq(schema.conversations.id, item.conversationId), isNewMessage)),
    db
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
      .onConflictDoNothing(),
  ]);

  return { contactId: contact.id };
}

/** Hands a conversation to a person. Never overwrites the reason of an existing pause. */
export async function markPendingHuman(
  d1: D1Database,
  conversationId: string,
  reason: string,
): Promise<void> {
  await getDb(d1)
    .update(schema.conversations)
    .set({
      aiPaused: true,
      status: "pending_human",
      pausedReason: reason,
      updatedAt: Date.now(),
    })
    .where(
      and(eq(schema.conversations.id, conversationId), eq(schema.conversations.aiPaused, false)),
    );
}
