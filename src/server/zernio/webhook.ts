import { createHash } from "node:crypto";
import { phoneDigits, toE164Digits } from "../delivery/phone";

const ATTACHMENT_TYPES = ["image", "video", "audio", "file", "sticker"] as const;
const DELIVERY_STATUSES = ["sent", "delivered", "read", "failed"] as const;

export interface NormalizedZernioWebhook {
  eventId: string;
  event: string;
  accountId: string;
  conversationId?: string;
  /** The platform's message id when Zernio sends one, which is also what the send API returns. */
  messageId?: string;
  /** Digits only. Never the business's own number. */
  senderPhone?: string;
  senderName?: string;
  text: string;
  source?: string;
  sentVia?: string;
  isHumanCoexistenceReply: boolean;
  isBotEcho: boolean;
  isGroup: boolean;
  standby: boolean;
  attachment?: {
    url: string;
    type: "image" | "video" | "audio" | "file" | "sticker";
    mimeType?: string;
  };
  deliveryStatus?: "sent" | "delivered" | "read" | "failed";
  /** When the webhook arrived, so that queue retries keep the original time. */
  receivedAt?: number;
}

type Json = Record<string, unknown>;

export async function verifyZernioSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const received = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody)));
  const expected = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");

  if (received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}

function asObject(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

/** The first non-blank string (or number, as a string) among the candidates. */
function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

/**
 * `sender.id` is the business-scoped user id when the user hides their number, and that id can look
 * like a phone number. So `id` counts only in older payloads, which have neither identity field.
 */
function senderPhoneOf(sender: Json): string | undefined {
  const isLegacy = !("phoneNumber" in sender) && !("businessScopedUserId" in sender);
  return toE164Digits(isLegacy ? sender.id : sender.phoneNumber) ?? undefined;
}

/** Accepts Zernio's nested envelope and the flat `payload.data.*` one. `null` means ignore the event. */
export function normalizeZernioWebhook(
  payload: Record<string, unknown>,
  headers: Headers,
): NormalizedZernioWebhook | null {
  const msgObj = asObject(payload.message);
  const data = asObject(payload.data);
  const account = asObject(payload.account);
  const conversation = asObject(payload.conversation);
  const metadatas = [payload.metadata, msgObj?.metadata, data?.metadata].map(asObject);

  const sources = [
    msgObj?.source,
    payload.source,
    data?.source,
    ...metadatas.map((metadata) => metadata?.source),
  ];
  if (payload.test === true || sources.includes("coexistence_history")) return null;
  const platform = firstString(msgObj?.platform);
  if (platform && platform !== "whatsapp") return null;

  const event = headers.get("X-Zernio-Event") ?? String(payload.event ?? "");
  // A redelivery must get the same id. A message id alone is shared by all events about that message.
  const eventId =
    firstString(headers.get("X-Zernio-Event-Id"), headers.get("webhook-id"), payload.id) ??
    `${event}:${
      firstString(msgObj?.id, payload.messageId, data?.messageId) ??
      createHash("sha256").update(JSON.stringify(payload)).digest("hex")
    }`;

  const source = firstString(...sources);
  const sentVia = firstString(
    msgObj?.sentVia,
    payload.sentVia,
    data?.sentVia,
    ...metadatas.map((metadata) => metadata?.sentVia),
  );
  const isSent = event === "message.sent";
  const isBotEcho = isSent && sentVia === "api";
  const isHumanCoexistenceReply =
    isSent &&
    !isBotEcho &&
    (sentVia === "human" ||
      sentVia === "app" ||
      source === "whatsapp_business_app" ||
      source === "meta_business_agent");

  // On outgoing messages `sender` is the business itself, so it must not reach a contact record.
  const sender =
    isSent || msgObj?.direction === "outgoing" ? undefined : asObject(msgObj?.sender);
  const senderPhone = sender
    ? senderPhoneOf(sender)
    : (phoneDigits(payload.participantId) ?? phoneDigits(data?.from));

  return {
    eventId,
    event,
    accountId:
      firstString(account?.id, account?.accountId, payload.accountId, data?.accountId) ?? "",
    conversationId: firstString(
      msgObj?.conversationId,
      payload.conversationId,
      data?.conversationId,
      conversation?.id,
    ),
    messageId: firstString(
      msgObj?.platformMessageId,
      msgObj?.id,
      payload.messageId,
      data?.messageId,
    ),
    senderPhone,
    senderName: firstString(sender?.name, payload.participantName, data?.senderName),
    text:
      firstString(
        msgObj?.text,
        payload.message,
        data?.text,
        ...metadatas.map((metadata) => asObject(metadata?.interactiveReply)?.title),
      ) ?? "",
    source,
    sentVia,
    isHumanCoexistenceReply,
    isBotEcho,
    isGroup: [payload, msgObj, data, conversation].some((level) => level?.isGroup === true),
    standby: [payload, msgObj, data, ...metadatas].some((level) => level?.standby === true),
    attachment: normalizeAttachment(msgObj, data),
    deliveryStatus:
      oneOf(DELIVERY_STATUSES, data?.status) ??
      oneOf(DELIVERY_STATUSES, event.replace(/^message\./, "")),
  };
}

function normalizeAttachment(
  msgObj: Json | undefined,
  data: Json | undefined,
): NormalizedZernioWebhook["attachment"] {
  const first = Array.isArray(msgObj?.attachments) ? asObject(msgObj.attachments[0]) : undefined;
  const nestedUrl = firstString(first?.url);
  const url = nestedUrl ?? firstString(data?.attachmentUrl);
  if (!url) return undefined;
  const [type, mimeType] = nestedUrl
    ? [first?.type, first?.mimeType]
    : [data?.attachmentType, data?.mimeType];
  return { url, type: oneOf(ATTACHMENT_TYPES, type) ?? "file", mimeType: firstString(mimeType) };
}
