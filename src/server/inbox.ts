import { desc, eq, max, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import * as schema from "../db/schema";

/** Messages shown in one chat. */
export const THREAD_LIMIT = 250;

/**
 * A stamp that changes whenever a chat page or the chat list would show something new. Open pages
 * ask for it every few seconds, so it reads only a few rows, all through indexes.
 *
 * Times alone are not enough: a voice note is stored after its download, with the earlier time it
 * was received. The unread count and SQLite's insertion order (`rowid`) reveal those.
 */
export async function readInboxVersion(d1: D1Database, conversationId?: string): Promise<string> {
  const db = getDb(d1);
  if (conversationId === undefined) {
    const latest = await Promise.all([
      ...schema.conversations.status.enumValues.map((status) =>
        db
          .select({ at: max(schema.conversations.updatedAt) })
          .from(schema.conversations)
          .where(eq(schema.conversations.status, status)),
      ),
      db.select({ at: sql<number | null>`max(rowid)` }).from(schema.messagesIndex),
    ]);
    return latest.map(([row]) => row?.at ?? 0).join(":");
  }
  const [[conversation], [message]] = await Promise.all([
    db
      .select({
        at: schema.conversations.updatedAt,
        unread: schema.conversations.unreadCount,
      })
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversationId)),
    db
      .select({ id: schema.messagesIndex.id })
      .from(schema.messagesIndex)
      .where(eq(schema.messagesIndex.conversationId, conversationId))
      .orderBy(desc(schema.messagesIndex.createdAt))
      .limit(1),
  ]);
  return `${conversation?.at ?? 0}:${conversation?.unread ?? 0}:${message?.id ?? ""}`;
}

/** The newest messages of a chat, oldest first. */
export async function readThreadMessages(
  d1: D1Database,
  conversationId: string,
): Promise<(typeof schema.messagesIndex.$inferSelect)[]> {
  const newestFirst = await getDb(d1)
    .select()
    .from(schema.messagesIndex)
    .where(eq(schema.messagesIndex.conversationId, conversationId))
    .orderBy(desc(schema.messagesIndex.createdAt))
    .limit(THREAD_LIMIT);
  return newestFirst.reverse();
}
