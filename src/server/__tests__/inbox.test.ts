import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { ensureDefaultAgentProfile, getDb } from "../../db/client";
import * as schema from "../../db/schema";
import { markPendingHuman, recordInbound } from "../delivery/inbound-store";
import { readInboxVersion, readThreadMessages, THREAD_LIMIT } from "../inbox";
import { createTestD1 } from "./test-d1";

let d1: D1Database;
beforeEach(() => {
  d1 = createTestD1();
});

async function receive(eventId: string, conversationId = "conv_1", receivedAt = 1_000) {
  await recordInbound(
    d1,
    {
      eventId,
      conversationId,
      accountId: "acc_1",
      senderPhone: conversationId === "conv_1" ? "60123456789" : "60198765432",
      messageType: "text",
      text: eventId,
      receivedAt,
    } as Parameters<typeof recordInbound>[1],
    await ensureDefaultAgentProfile(d1),
  );
}
const versions = () => Promise.all([readInboxVersion(d1, "conv_1"), readInboxVersion(d1)]);

describe("readInboxVersion", () => {
  it("stays the same until something happens", async () => {
    await receive("evt_1");
    expect(await versions()).toEqual(await versions());
  });

  it("changes a chat's stamp for its own messages only, even within one millisecond", async () => {
    await receive("evt_1");
    const [chat] = await versions();
    await receive("evt_other", "conv_2", 2_000);
    expect((await versions())[0]).toBe(chat);
    await receive("evt_2");
    expect((await versions())[0]).not.toBe(chat);
  });

  it("notices a message stored late with an earlier time, as after a slow download", async () => {
    await receive("evt_text", "conv_1", 5_000);
    await receive("evt_newer", "conv_2", 9_000);
    const [chat, list] = await versions();
    await receive("evt_voice_note", "conv_1", 4_000);
    const [chatAfter, listAfter] = await versions();
    expect(chatAfter).not.toBe(chat);
    expect(listAfter).not.toBe(list);
  });

  it("changes the list's stamp for a new chat, a new message and a handover", async () => {
    const seen = new Set([await readInboxVersion(d1)]);
    await receive("evt_1");
    seen.add(await readInboxVersion(d1));
    await receive("evt_other", "conv_2", 2_000);
    seen.add(await readInboxVersion(d1));
    await receive("evt_2", "conv_1", 3_000);
    seen.add(await readInboxVersion(d1));
    await markPendingHuman(d1, "conv_2", "Asked for a person");
    seen.add(await readInboxVersion(d1));
    expect(seen.size).toBe(5);
  });
});

describe("readThreadMessages", () => {
  it("keeps the newest messages of a long chat, oldest first", async () => {
    await receive("evt_first");
    const db = getDb(d1);
    for (let i = 1; i <= THREAD_LIMIT; i++) {
      await db.insert(schema.messagesIndex).values({
        id: `m_${i}`,
        conversationId: "conv_1",
        direction: "in",
        messageType: "text",
        createdAt: 1_000 + i,
      });
    }
    expect(await db.$count(schema.messagesIndex, eq(schema.messagesIndex.conversationId, "conv_1"))).toBe(
      THREAD_LIMIT + 1,
    );

    const shown = await readThreadMessages(d1, "conv_1");
    expect(shown).toHaveLength(THREAD_LIMIT);
    expect(shown[0].id).toBe("m_1");
    expect(shown.at(-1)?.id).toBe(`m_${THREAD_LIMIT}`);
  });
});
