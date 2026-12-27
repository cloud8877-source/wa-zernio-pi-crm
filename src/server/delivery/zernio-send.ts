const ZERNIO_API_BASE = "https://zernio.com/api";
const ZERNIO_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const MAX_INLINE_WAIT_MS = 10_000;

/**
 * - `sent`: accepted, with the provider's message id.
 * - `rejected`: definitely not sent.
 * - `lost`: no response arrived. Only the same body and key may be sent again.
 * - `unknown`: the provider failed after it may have delivered. Must not be sent again.
 * - `blocked`: `beforeAttempt` refused, so nothing more was sent.
 */
export type SendResult =
  | { kind: "sent"; messageId: string; simulated: boolean }
  | { kind: "rejected" | "lost" | "unknown"; detail: string }
  | { kind: "blocked" };

export interface SendRequest {
  apiKey: string | undefined;
  conversationId: string;
  /** Sent byte for byte on every attempt, because Zernio ties the key to the body. */
  bodyJson: string;
  /** At most 255 characters. Zernio remembers it for 24 hours. */
  idempotencyKey: string;
  /** Set when an earlier run lost the response to this same message. */
  mayAlreadyBeSent?: boolean;
  /** Runs before every attempt, with nothing awaited between its answer and the request. */
  beforeAttempt?: () => Promise<boolean>;
}

export function isZernioOfflineKey(apiKey: string | undefined): boolean {
  const key = apiKey?.trim().toLowerCase();
  return (
    !key ||
    key.startsWith("zrn_local_placeholder") ||
    key.startsWith("zrn_replace_me") ||
    key.endsWith("_replace_me") ||
    key.endsWith("_placeholder")
  );
}

export async function postToZernio(
  apiKey: string,
  conversationId: string,
  action: "messages" | "typing",
  bodyJson: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(
    `${ZERNIO_API_BASE}/v1/inbox/conversations/${encodeURIComponent(conversationId)}/${action}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: bodyJson,
      redirect: "manual",
      signal: AbortSignal.timeout(ZERNIO_TIMEOUT_MS),
    },
  );
}

/** Sends one message, repeating only what Zernio's idempotency rules make safe to repeat. */
export async function sendZernioMessage(request: SendRequest): Promise<SendResult> {
  let lost: SendResult | undefined = request.mayAlreadyBeSent
    ? { kind: "lost", detail: "An earlier attempt got no response" }
    : undefined;
  for (let attempt = 1; ; attempt++) {
    if (request.beforeAttempt && !(await request.beforeAttempt())) {
      return { kind: "blocked" };
    }
    if (isZernioOfflineKey(request.apiKey)) {
      return { kind: "sent", messageId: `local_msg_${crypto.randomUUID()}`, simulated: true };
    }

    const outcome = await attemptSend(request, request.apiKey as string, lost !== undefined);
    if (outcome.kind !== "retry") return outcome;
    if (outcome.lost) lost = { kind: "lost", detail: outcome.detail };

    const waitMs = outcome.retryAfterMs ?? 1000 * 3 ** (attempt - 1);
    if (attempt >= MAX_ATTEMPTS || waitMs > MAX_INLINE_WAIT_MS) {
      return lost ?? { kind: "rejected", detail: outcome.detail };
    }
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

type AttemptOutcome =
  | Exclude<SendResult, { kind: "blocked" }>
  | { kind: "retry"; lost: boolean; detail: string; retryAfterMs?: number };

async function attemptSend(
  request: SendRequest,
  apiKey: string,
  afterLostAttempt: boolean,
): Promise<AttemptOutcome> {
  let response: Response;
  let text: string;
  try {
    response = await postToZernio(apiKey, request.conversationId, "messages", request.bodyJson, {
      "Idempotency-Key": request.idempotencyKey,
    });
    text = await response.text();
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return { kind: "retry", lost: true, detail: `No response from Zernio (${name})` };
  }

  const { status } = response;
  if (response.ok) {
    return {
      kind: "sent",
      messageId: parseMessageId(text) ?? request.idempotencyKey,
      simulated: false,
    };
  }

  const detail = `Zernio send failed (${status}): ${redactSecret(text, apiKey).slice(0, 300)}`;
  const retryAfterMs = parseRetryAfter(response.headers.get("Retry-After"));
  if (status === 429) return { kind: "retry", lost: false, detail, retryAfterMs };
  // 409 also means "account disconnected"; only a request already in flight is worth waiting for.
  if (status === 408 || (status === 409 && (afterLostAttempt || /idempoten/i.test(text)))) {
    return { kind: "retry", lost: true, detail, retryAfterMs };
  }
  // Meta may have delivered the message before a 5xx, so a repeat could reach the customer twice.
  if (status >= 500) return { kind: "unknown", detail };
  return { kind: "rejected", detail };
}

function parseRetryAfter(header: string | null): number | undefined {
  const seconds = header === null ? Number.NaN : Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

function parseMessageId(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as {
      id?: string;
      messageId?: string;
      message?: { id?: string };
      data?: { id?: string; messageId?: string };
    } | null;
    return (
      parsed?.id ||
      parsed?.messageId ||
      parsed?.message?.id ||
      parsed?.data?.id ||
      parsed?.data?.messageId ||
      undefined
    );
  } catch {
    return undefined;
  }
}

function redactSecret(text: string, secret: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replaceAll(secret.trim(), "[REDACTED]");
}
