import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../db/client";
import * as schema from "../../../db/schema";
import { WindowFollowupWorkflow, makeWindowWorkflowId } from "../../workflows/window-followup";
import { chunkDocumentText, processKbIngestJob, searchKbChunksD1 } from "../ingest";

vi.mock("cloudflare:workers", () => ({
  WorkflowEntrypoint: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

/** An in-memory SQLite database with the real migration, behind the part of D1's API drizzle uses. */
function createTestD1(): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("drizzle/0000_init.sql", "utf8"));
  const statement = (sql: string, params: SQLInputValue[] = []) => {
    if (params.length > 100) throw new Error("D1 allows 100 bound parameters");
    const all = async () => ({ results: sqlite.prepare(sql).all(...params), success: true, meta: {} });
    return {
      bind: (...values: SQLInputValue[]) => statement(sql, values),
      all,
      run: all,
      raw: async () => sqlite.prepare(sql).all(...params).map((row) => Object.values(row)),
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: ReturnType<typeof statement>[]) => {
      const results = [];
      for (const item of statements) results.push(await item.all());
      return results;
    },
  } as unknown as D1Database;
}

let d1: D1Database;
beforeEach(() => {
  d1 = createTestD1();
});

describe("chunkDocumentText", () => {
  it("handles empty and short text", () => {
    expect(chunkDocumentText("")).toEqual([]);
    expect(chunkDocumentText(" \r\n\r\n ")).toEqual([]);
    expect(chunkDocumentText("One\r\nTwo")).toEqual(["One\nTwo"]);
  });

  it("breaks long text at paragraphs and repeats the overlap", () => {
    const first = "a".repeat(600);
    const second = "b".repeat(600);
    const chunks = chunkDocumentText(`${first}\n\n${second}`);
    expect(chunks[0]).toBe(first);
    expect(chunks[1]).toBe(`${"a".repeat(120)}\n\n${second}`);
    expect(chunks).toHaveLength(2);
  });

  it("covers unbroken text and terminates even when overlap exceeds the chunk size", () => {
    const chunks = chunkDocumentText("x".repeat(2000));
    expect(chunks.map((chunk) => chunk.length)).toEqual([800, 800, 640]);
    expect(chunkDocumentText("abcdef", 3, 10).at(-1)).toBe("def");
  });
});

describe("makeWindowWorkflowId", () => {
  const now = 1_800_000_000_000;

  it("is deterministic, valid and at most 64 characters", () => {
    const messy = "conv id/+@#é ".repeat(10).slice(0, 120);
    for (const id of ["conv_1", messy, "c".repeat(120), ""]) {
      const workflowId = makeWindowWorkflowId(id, now);
      expect(workflowId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(makeWindowWorkflowId(id, now)).toBe(workflowId);
    }
  });

  it("differs for ids that only sanitizing or truncating makes alike, and for each message", () => {
    const long = "c".repeat(120);
    expect(makeWindowWorkflowId("a b", now)).not.toBe(makeWindowWorkflowId("a/b", now));
    expect(makeWindowWorkflowId(`${long}1`, now)).not.toBe(makeWindowWorkflowId(`${long}2`, now));
    expect(makeWindowWorkflowId(long, now)).not.toBe(makeWindowWorkflowId(long, now + 1));
  });
});

describe("knowledge base", () => {
  const job = { docId: "doc", r2Key: "kb/doc.txt", title: "Shipping FAQ", namespace: "default" };
  const seedDocument = (id = "doc") =>
    getDb(d1).insert(schema.kbDocuments).values({ id, title: "Shipping FAQ", r2Key: "kb/doc.txt", createdAt: 1 });
  const document = () =>
    getDb(d1).query.kbDocuments.findFirst({ where: eq(schema.kbDocuments.id, "doc") });
  const makeEnv = (text: string | null, run: () => Promise<unknown>, upsert = vi.fn()) =>
    ({
      DB: d1,
      MEDIA_BUCKET: { get: async () => (text === null ? null : { text: async () => text }) },
      AI: { run },
      KB_INDEX: { upsert },
    }) as unknown as Env;
  const offline = async () => {
    throw new Error("AI binding needs remote access");
  };

  it("replaces a document's chunks and stays searchable when embeddings are unavailable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await seedDocument();
    await processKbIngestJob(job, makeEnv("word ".repeat(4000), offline));
    expect((await document())?.chunkCount).toBeGreaterThan(14);

    await processKbIngestJob(job, makeEnv("We ship to Penang daily.", offline));
    expect(await document()).toMatchObject({ status: "ready", chunkCount: 1, errorMessage: null });
    expect(await searchKbChunksD1(d1, "penang", "default")).toMatchObject([
      { id: "doc:0", text: "We ship to Penang daily." },
    ]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("indexes embeddings when they are available", async () => {
    await seedDocument();
    const upsert = vi.fn();
    await processKbIngestJob(job, makeEnv("Hello", async () => ({ data: [[0.1, 0.2]] }), upsert));
    expect(upsert.mock.calls[0][0]).toMatchObject([
      { id: "doc:0", values: [0.1, 0.2], namespace: "default" },
    ]);
  });

  it("marks the document failed and rethrows when the file is missing or empty", async () => {
    await seedDocument();
    await expect(processKbIngestJob(job, makeEnv(null, offline))).rejects.toThrow("not found");
    expect(await document()).toMatchObject({ status: "failed", errorMessage: expect.stringContaining("not found") });
    await expect(processKbIngestJob(job, makeEnv("  ", offline))).rejects.toThrow("no text");
  });

  it("ranks matches first, stays in the namespace and falls back to recent chunks", async () => {
    await seedDocument();
    const chunk = (idx: number, title: string, content: string, namespace = "default") => ({
      id: `doc:${idx}`, docId: "doc", namespace, chunkIdx: idx, title, content, createdAt: idx,
    });
    await getDb(d1).insert(schema.kbChunks).values([
      chunk(0, "Opening hours", "We open at nine."),
      chunk(1, "Policies", "Ask about a refund by email."),
      chunk(2, "Refund policy", "A refund takes five days."),
      chunk(3, "Refund policy", "Another tenant's refund.", "other"),
    ]);
    const hits = await searchKbChunksD1(d1, "Refund?", "default");
    expect(hits.map((hit) => hit.id)).toEqual(["doc:2", "doc:1"]);
    expect(hits[0].score).toBeGreaterThan(hits[1].score);

    const fallback = await searchKbChunksD1(d1, "zzz", "default", 2);
    expect(fallback.map((hit) => [hit.id, hit.score])).toEqual([["doc:2", 0.1], ["doc:1", 0.1]]);
  });
});

describe("WindowFollowupWorkflow", () => {
  const run = async (inboundTimestamp: number) => {
    const step = { sleep: vi.fn(), do: (_name: string, work: () => Promise<unknown>) => work() };
    const workflow = new WindowFollowupWorkflow({} as ExecutionContext, { DB: d1 } as Env);
    const payload = { conversationId: "conv", contactId: "contact", inboundTimestamp };
    const result = await workflow.run({ payload } as never, step as never);
    expect(step.sleep).toHaveBeenCalledWith("wait-23-hours", "23 hours");
    const conv = await getDb(d1).query.conversations.findFirst();
    return [result, conv?.windowExpiringFlag];
  };
  const seed = async (status: "open" | "resolved") => {
    const db = getDb(d1);
    await db.insert(schema.contacts).values({
      id: "contact", zernioAccountId: "acc", waPhone: "60123", lastInboundAt: 1000, createdAt: 1, updatedAt: 1,
    });
    await db.insert(schema.conversations).values({
      id: "conv", contactId: "contact", zernioAccountId: "acc", status, updatedAt: 1,
    });
  };

  it("flags the conversation only if the customer has not written since", async () => {
    await seed("open");
    expect(await run(999)).toEqual(["window-already-refreshed", false]);
    expect(await run(1000)).toEqual(["flagged-expiring", true]);
  });

  it("skips missing and resolved conversations", async () => {
    expect(await run(1000)).toEqual(["skipped", undefined]);
    await seed("resolved");
    expect(await run(1000)).toEqual(["skipped", false]);
  });
});
