import serverEntry from "@tanstack/react-start/server-entry";
import { eq } from "drizzle-orm";
import { ensureDefaultAgentProfile, getDb } from "./db/client";
import * as schema from "./db/schema";
import { verifyAdminSession } from "./server/auth";
import {
  type InboundMessageItem,
  markPendingHuman,
  recordInbound,
} from "./server/delivery/inbound-store";
import { ConversationAgent } from "./server/do/conversation-agent";
import { type KbIngestJob, processKbIngestJob } from "./server/kb/ingest";
import { handleMcpRequest } from "./server/mcp/server";
import { resolveEffectiveEnv } from "./server/settings-crypto";
import {
  makeWindowWorkflowId,
  WindowFollowupWorkflow,
} from "./server/workflows/window-followup";
import { ZernioWhatsAppClient } from "./server/zernio/client";
import {
  type NormalizedZernioWebhook,
  normalizeZernioWebhook,
  verifyZernioSignature,
} from "./server/zernio/webhook";

export { ConversationAgent, WindowFollowupWorkflow };

const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024; // 1 MB
const DEDUP_KV_TTL_SECONDS = 24 * 60 * 60;
/** First delivery plus `maxRetries` of the wa-inbound trigger in cloudflare.config.ts. */
const WA_INBOUND_MAX_ATTEMPTS = 4;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function readBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 413 }> {
  const declaredLen = request.headers.get("Content-Length");
  if (declaredLen !== null) {
    const parsed = Number(declaredLen);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel("Webhook payload exceeds 1 MB limit").catch(() => {});
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(combined) };
}

function sanitizeKeySegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "item";
}

function isSafeMediaKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("\\") || key.includes("\0")) {
    return false;
  }
  const segments = key.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

function arrayBufferToBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < view.length; i += chunkSize) {
    const slice = view.subarray(i, Math.min(i + chunkSize, view.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function handleZernioWebhook(request: Request, env: Env): Promise<Response> {
  const bodyResult = await readBodyWithLimit(request, MAX_WEBHOOK_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse({ error: "Payload exceeds 1 MB limit" }, 413);
  }

  const effEnv = await resolveEffectiveEnv(env.DB, env);
  const signature = request.headers.get("X-Zernio-Signature");
  const valid = await verifyZernioSignature(
    bodyResult.text,
    signature,
    effEnv.ZERNIO_WEBHOOK_SECRET ?? "",
  );
  if (!valid) {
    return jsonResponse({ error: "Invalid Zernio signature" }, 400);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(bodyResult.text);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return jsonResponse({ error: "Expected JSON object payload" }, 400);
  }

  const normalized = normalizeZernioWebhook(
    payload as Record<string, unknown>,
    request.headers,
  );
  if (!normalized) {
    return jsonResponse({ ok: true, ignored: true });
  }

  const dedupKey = `zernio:evt:${normalized.eventId}`;
  // A shortcut only: the queue consumer and the conversation agent recognize duplicates themselves.
  const alreadySeen = await env.CACHE_KV.get(dedupKey).catch(() => null);
  if (alreadySeen) {
    return jsonResponse({ ok: true, duplicate: true, eventId: normalized.eventId });
  }

  try {
    await env.WA_INBOUND_QUEUE.send({ ...normalized, receivedAt: Date.now() });
  } catch (error) {
    console.error("wa-inbound enqueue failed:", error instanceof Error ? error.message : error);
    return jsonResponse({ error: "Temporarily unavailable, please retry" }, 503);
  }
  // Only after the queue has the event, so that a failed delivery is accepted when it is repeated.
  await env.CACHE_KV.put(dedupKey, "1", { expirationTtl: DEDUP_KV_TTL_SECONDS }).catch(() => {});

  return jsonResponse({ ok: true, eventId: normalized.eventId });
}

async function handleMediaRequest(request: Request, env: Env, pathname: string): Promise<Response> {
  if (!(await verifyAdminSession(request, env))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encodedKey = pathname.slice("/api/media/".length);
  let key: string;
  try {
    key = decodeURIComponent(encodedKey);
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  if (!isSafeMediaKey(key)) {
    return new Response("Invalid media path", { status: 400 });
  }

  const object = await env.MEDIA_BUCKET.get(key);
  if (!object) {
    return new Response("Not Found", { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/octet-stream");
  }
  if (object.httpEtag) {
    headers.set("ETag", object.httpEtag);
  }
  headers.set("Cache-Control", "private, max-age=3600");
  headers.set("X-Content-Type-Options", "nosniff");

  return new Response(object.body, { status: 200, headers });
}

export async function processWaInboundEvent(
  evt: NormalizedZernioWebhook,
  env: Env,
): Promise<void> {
  if (!isAutomatable(evt)) return;

  const now = evt.receivedAt ?? Date.now();
  const effEnv = await resolveEffectiveEnv(env.DB, env);
  const db = getDb(env.DB);
  const accountId = evt.accountId || effEnv.ZERNIO_DEFAULT_ACCOUNT_ID || "default";

  const finished = await db.query.webhookEvents.findFirst({
    where: eq(schema.webhookEvents.eventId, evt.eventId),
  });
  if (finished) return;

  await handleInboundEvent(evt, env, effEnv, accountId, now);

  // Written last: a failure above must leave the event open for the queue's next attempt. Every step
  // above can be repeated, so losing this write costs nothing.
  try {
    await db
      .insert(schema.webhookEvents)
      .values({
        eventId: evt.eventId,
        eventType: evt.event || "unknown",
        accountId,
        receivedAt: now,
      })
      .onConflictDoNothing();
  } catch (error) {
    console.warn("Webhook event not logged:", error instanceof Error ? error.message : error);
  }
}

function toInboundItem(
  evt: NormalizedZernioWebhook & { conversationId: string },
  accountId: string,
  receivedAt: number,
  text = evt.text ?? "",
  mediaR2Key: string | null = null,
): InboundMessageItem {
  return {
    eventId: evt.eventId,
    conversationId: evt.conversationId,
    accountId,
    sourceAccountId: evt.accountId || null,
    senderPhone: evt.senderPhone ?? null,
    displayName: evt.senderName ?? null,
    messageType: evt.attachment?.type ?? "text",
    text,
    mediaR2Key,
    receivedAt,
  };
}

/**
 * The conversation agent never accepted this message, so nothing will answer it. Shows it in the
 * inbox as waiting for a person.
 */
async function surfaceUndeliveredInbound(evt: NormalizedZernioWebhook, env: Env): Promise<void> {
  if (!isAutomatable(evt) || evt.event !== "message.received") return;
  const effEnv = await resolveEffectiveEnv(env.DB, env);
  const accountId = evt.accountId || effEnv.ZERNIO_DEFAULT_ACCOUNT_ID || "default";
  await recordInbound(
    env.DB,
    toInboundItem(evt, accountId, evt.receivedAt ?? Date.now()),
    await ensureDefaultAgentProfile(env.DB),
  );
  await markPendingHuman(
    env.DB,
    evt.conversationId,
    "This message could not be processed automatically",
  );
}

function isAutomatable(
  evt: NormalizedZernioWebhook | undefined,
): evt is NormalizedZernioWebhook & { conversationId: string } {
  return Boolean(evt && !evt.isGroup && !evt.standby && !evt.isBotEcho && evt.conversationId);
}

async function handleInboundEvent(
  evt: NormalizedZernioWebhook & { conversationId: string },
  env: Env,
  effEnv: Env,
  accountId: string,
  now: number,
): Promise<void> {
  const db = getDb(env.DB);

  const doKey = `${accountId}:${evt.conversationId}`;
  const agent = env.CONVERSATION_AGENT.getByName(doKey);

  if (evt.isHumanCoexistenceReply) {
    const reason = evt.source ? `coexistence:${evt.source}` : "human_coexistence_reply";
    await agent.handleHumanTakeover(evt.conversationId, reason);
    return;
  }

  if (
    evt.event === "message.delivered" ||
    evt.event === "message.read" ||
    evt.event === "message.failed"
  ) {
    if (evt.messageId && evt.deliveryStatus) {
      await db
        .update(schema.messagesIndex)
        .set({ deliveryStatus: evt.deliveryStatus })
        .where(eq(schema.messagesIndex.id, evt.messageId));
    }
    return;
  }

  if (evt.event !== "message.received") {
    return;
  }

  let mediaR2Key: string | null = null;
  let text = evt.text ?? "";

  if (evt.attachment?.url) {
    try {
      const client = new ZernioWhatsAppClient(effEnv.ZERNIO_API_KEY ?? "");
      const downloaded = await client.downloadAttachment(evt.attachment.url);
      const r2Key = `wa/${sanitizeKeySegment(evt.conversationId)}/${sanitizeKeySegment(evt.eventId)}`;
      await env.MEDIA_BUCKET.put(r2Key, downloaded.bytes, {
        httpMetadata: {
          contentType: evt.attachment.mimeType || downloaded.contentType,
        },
      });
      mediaR2Key = r2Key;

      if (evt.attachment.type === "audio" && env.AI) {
        try {
          const transcription = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
            audio: arrayBufferToBase64(downloaded.bytes),
          });
          const transcript =
            typeof transcription?.text === "string" ? transcription.text.trim() : "";
          if (transcript) {
            text = text
              ? `${text}\n[Voice note]: ${transcript}`
              : `[Voice note]: ${transcript}`;
          }
        } catch (whisperError) {
          console.warn(
            "Audio transcription skipped:",
            whisperError instanceof Error ? whisperError.message : whisperError,
          );
        }
      }
    } catch (downloadError) {
      console.warn(
        "Inbound attachment download skipped:",
        downloadError instanceof Error ? downloadError.message : downloadError,
      );
    }
  }

  const accepted = await agent.enqueueInbound(
    toInboundItem(evt, accountId, now, text, mediaR2Key),
  );

  try {
    await env.WINDOW_FOLLOWUP_WORKFLOW.create({
      id: makeWindowWorkflowId(evt.conversationId, accepted.receivedAt),
      params: {
        conversationId: evt.conversationId,
        contactId: accepted.contactId ?? "",
        inboundTimestamp: accepted.receivedAt,
      },
    });
  } catch (workflowError) {
    console.warn(
      "WindowFollowupWorkflow creation skipped:",
      workflowError instanceof Error ? workflowError.message : workflowError,
    );
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/mcp") {
      return handleMcpRequest(request, env, ctx);
    }

    if (url.pathname === "/api/webhooks/zernio" && request.method === "POST") {
      return handleZernioWebhook(request, env);
    }

    if (url.pathname.startsWith("/api/media/") && request.method === "GET") {
      return handleMediaRequest(request, env, url.pathname);
    }

    return serverEntry.fetch(request);
  },

  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    // An isolated preview prefixes its queue names, for example `preview-kb-ingest`.
    if (batch.queue === "kb-ingest" || batch.queue.endsWith("-kb-ingest")) {
      for (const msg of batch.messages) {
        try {
          await processKbIngestJob(msg.body as KbIngestJob, env);
          msg.ack();
        } catch (error) {
          console.error("kb-ingest consumer error:", error);
          msg.retry();
        }
      }
      return;
    }

    for (const msg of batch.messages) {
      try {
        await processWaInboundEvent(msg.body as NormalizedZernioWebhook, env);
        msg.ack();
      } catch (error) {
        console.error("wa-inbound consumer error:", error instanceof Error ? error.message : error);
        if (msg.attempts >= WA_INBOUND_MAX_ATTEMPTS) {
          await surfaceUndeliveredInbound(msg.body as NormalizedZernioWebhook, env).catch(() => {
            console.error("wa-inbound message could not be shown in the inbox");
          });
        }
        // The last retry moves the message to the dead-letter queue.
        msg.retry({ delaySeconds: 5 * 3 ** Math.min(msg.attempts, 4) });
      }
    }
  },
} satisfies ExportedHandler<Env>;
