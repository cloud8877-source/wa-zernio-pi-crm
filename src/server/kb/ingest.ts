import { asc, desc, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import * as schema from "../../db/schema";

const EMBEDDING_MODEL = "@cf/baai/bge-m3";
const EMBEDDING_BATCH = 16;
/** D1 allows 100 bound parameters per query, and a chunk row binds 7. */
const INSERT_BATCH = 14;
const VECTOR_DELETE_BATCH = 100;
const SEARCH_LIMIT = 500;
const FALLBACK_SCORE = 0.1;

export interface KbIngestJob {
  docId: string;
  r2Key: string;
  title: string;
  namespace: string;
}

/** Splits text into overlapping chunks, preferring paragraph, then line, boundaries. */
export function chunkDocumentText(text: string, maxChars = 800, overlap = 120): string[] {
  const source = text.replace(/\r\n/g, "\n").trim();
  const chunks: string[] = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(start + maxChars, source.length);
    if (end < source.length) {
      const window = source.slice(start, end);
      const breakAt = [window.lastIndexOf("\n\n"), window.lastIndexOf("\n")].find(
        (index) => index > maxChars / 2,
      );
      if (breakAt !== undefined) end = start + breakAt;
    }
    const chunk = source.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= source.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export async function processKbIngestJob(job: KbIngestJob, env: Env): Promise<void> {
  const db = getDb(env.DB);
  const setDocument = (values: Partial<typeof schema.kbDocuments.$inferInsert>) =>
    db.update(schema.kbDocuments).set(values).where(eq(schema.kbDocuments.id, job.docId));

  try {
    const previous = await db.query.kbDocuments.findFirst({
      where: eq(schema.kbDocuments.id, job.docId),
      columns: { chunkCount: true },
    });
    const obj = await env.MEDIA_BUCKET.get(job.r2Key);
    if (!obj) throw new Error(`Knowledge base file not found: ${job.r2Key}`);
    const chunks = chunkDocumentText(await obj.text());
    if (chunks.length === 0) throw new Error("Document contains no text");

    const createdAt = Date.now();
    const rows = chunks.map((content, chunkIdx) => ({
      id: `${job.docId}:${chunkIdx}`,
      docId: job.docId,
      namespace: job.namespace,
      chunkIdx,
      title: job.title,
      content,
      createdAt,
    }));
    // One batch is one transaction, so searches never see a half-replaced document.
    await db.batch([
      db.delete(schema.kbChunks).where(eq(schema.kbChunks.docId, job.docId)),
      ...inBatches(rows, INSERT_BATCH).map((batch) => db.insert(schema.kbChunks).values(batch)),
    ]);

    const vectorWork = await Promise.allSettled([
      indexEmbeddings(rows, env),
      deleteVectors(job.docId, chunks.length, previous?.chunkCount ?? 0, env),
    ]);
    const failures = vectorWork.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
    if (failures.length > 0) {
      console.warn(`Vector indexing incomplete for ${job.docId}; D1 search still works:`, ...failures);
    }

    await setDocument({ status: "ready", chunkCount: chunks.length, errorMessage: null });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    try {
      await setDocument({ status: "failed", errorMessage });
    } catch (updateError) {
      console.error(`Could not mark ${job.docId} as failed:`, updateError);
    }
    throw error;
  }
}

async function indexEmbeddings(
  rows: (typeof schema.kbChunks.$inferSelect)[],
  env: Env,
): Promise<void> {
  for (const batch of inBatches(rows, EMBEDDING_BATCH)) {
    const result = await env.AI.run(EMBEDDING_MODEL, { text: batch.map((row) => row.content) });
    const embeddings = "data" in result ? result.data : undefined;
    if (embeddings?.length !== batch.length) {
      throw new Error(`Expected ${batch.length} embeddings, got ${embeddings?.length ?? 0}`);
    }
    await env.KB_INDEX.upsert(
      batch.map((row, i) => ({
        id: row.id,
        values: embeddings[i],
        namespace: row.namespace,
        metadata: { docId: row.docId, chunkIdx: row.chunkIdx, title: row.title, content: row.content },
      })),
    );
  }
}

/** Deletes the vectors of chunks `from` (inclusive) to `to` (exclusive). */
async function deleteVectors(docId: string, from: number, to: number, env: Env): Promise<void> {
  const ids = Array.from({ length: Math.max(0, to - from) }, (_, i) => `${docId}:${from + i}`);
  for (const batch of inBatches(ids, VECTOR_DELETE_BATCH)) await env.KB_INDEX.deleteByIds(batch);
}

export async function getKbDocumentDetail(
  docId: string,
  env: Env,
): Promise<{
  document: typeof schema.kbDocuments.$inferSelect;
  rawContent: string;
  chunks: Array<{ chunkIdx: number; content: string }>;
} | null> {
  const db = getDb(env.DB);
  const document = await db.query.kbDocuments.findFirst({
    where: eq(schema.kbDocuments.id, docId),
  });
  if (!document) return null;

  const chunks = await db
    .select({ chunkIdx: schema.kbChunks.chunkIdx, content: schema.kbChunks.content })
    .from(schema.kbChunks)
    .where(eq(schema.kbChunks.docId, docId))
    .orderBy(asc(schema.kbChunks.chunkIdx));

  let rawContent: string | undefined;
  try {
    rawContent = await (await env.MEDIA_BUCKET.get(document.r2Key))?.text();
  } catch (error) {
    console.warn(`Could not read ${document.r2Key}; using its indexed chunks:`, error);
  }
  // Chunks overlap, so this fallback repeats some text.
  return { document, rawContent: rawContent ?? chunks.map((c) => c.content).join("\n\n"), chunks };
}

/** Creates a document, or replaces the one with `docId`, and indexes it before returning. */
export async function upsertKbDocument(
  input: { docId?: string; title: string; content: string; namespace?: string },
  env: Env,
): Promise<{
  docId: string;
  status: "queued" | "ready" | "failed";
  chunkCount: number;
  errorMessage: string | null;
}> {
  const title = input.title.trim();
  const content = input.content.trim();
  if (!title) throw new Error("Document title is required");
  if (!content) throw new Error("Document content is required");

  const db = getDb(env.DB);
  const docId = input.docId?.trim() || `kb_${crypto.randomUUID()}`;
  const byId = eq(schema.kbDocuments.id, docId);
  const existing = await db.query.kbDocuments.findFirst({ where: byId });
  const namespace = input.namespace?.trim() || existing?.namespace || "default";
  const safe = (segment: string) => segment.replace(/[^A-Za-z0-9._-]/g, "_");
  const r2Key = existing?.r2Key ?? `kb/${safe(namespace)}/${safe(docId)}.md`;

  if (existing) {
    // chunkCount stays, because the ingest needs it to find vectors that became stale.
    await db
      .update(schema.kbDocuments)
      .set({ title, namespace, status: "queued", errorMessage: null })
      .where(byId);
  } else {
    await db
      .insert(schema.kbDocuments)
      .values({ id: docId, title, r2Key, namespace, createdAt: Date.now() });
  }

  try {
    await env.MEDIA_BUCKET.put(r2Key, content, {
      httpMetadata: { contentType: "text/markdown; charset=utf-8" },
    });
    await processKbIngestJob({ docId, r2Key, title, namespace }, env);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    await db.update(schema.kbDocuments).set({ status: "failed", errorMessage }).where(byId);
  }

  const saved = await db.query.kbDocuments.findFirst({ where: byId });
  if (!saved) throw new Error("The document was deleted while it was being indexed");
  const { status, chunkCount, errorMessage } = saved;
  return { docId, status, chunkCount, errorMessage };
}

export async function deleteKbDocument(docId: string, env: Env): Promise<{ deleted: boolean }> {
  const db = getDb(env.DB);
  const document = await db.query.kbDocuments.findFirst({
    where: eq(schema.kbDocuments.id, docId),
  });
  if (!document) return { deleted: false };

  try {
    await env.MEDIA_BUCKET.delete(document.r2Key);
  } catch (error) {
    console.warn(`Could not delete ${document.r2Key}:`, error);
  }
  try {
    await deleteVectors(docId, 0, document.chunkCount, env);
  } catch (error) {
    console.warn(`Could not delete the vectors of ${docId}:`, error);
  }
  await db.batch([
    db.delete(schema.kbChunks).where(eq(schema.kbChunks.docId, docId)),
    db.delete(schema.kbDocuments).where(eq(schema.kbDocuments.id, docId)),
  ]);
  return { deleted: true };
}

function inBatches<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

/** Keyword search over D1, for when Vectorize is unavailable. Scores range from 0 to 1. */
export async function searchKbChunksD1(
  d1: D1Database,
  query: string,
  namespace: string,
  topK = 4,
): Promise<Array<{ id: string; title: string; text: string; score: number }>> {
  const rows = await getDb(d1)
    .select()
    .from(schema.kbChunks)
    .where(eq(schema.kbChunks.namespace, namespace))
    .orderBy(desc(schema.kbChunks.createdAt), asc(schema.kbChunks.chunkIdx))
    .limit(SEARCH_LIMIT);

  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])];
  const scored = rows.map((row) => {
    const title = row.title.toLowerCase();
    const content = row.content.toLowerCase();
    const points = terms.reduce(
      (sum, term) => sum + (title.includes(term) ? 2 : 0) + (content.includes(term) ? 1 : 0),
      0,
    );
    return { id: row.id, title: row.title, text: row.content, score: points / (3 * terms.length || 1) };
  });

  const matches = scored.filter((chunk) => chunk.score > 0).sort((a, b) => b.score - a.score);
  if (matches.length > 0) return matches.slice(0, topK);
  // Nothing matched: recent chunks still give the model some context in a small FAQ.
  return scored.slice(0, topK).map((chunk) => ({ ...chunk, score: FALLBACK_SCORE }));
}
