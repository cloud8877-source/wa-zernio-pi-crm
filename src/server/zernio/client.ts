const API_BASE = "https://zernio.com/api/v1";
const MAX_ERROR_CHARS = 500;
const WEBHOOK_EVENTS = ["message.received", "message.sent"];

export interface ZernioAccount {
  id: string;
  name: string;
  active: boolean;
  phone?: string;
}

/** A webhook subscription, without its signing secret or custom headers. */
export interface ZernioWebhookInfo {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  /** Empty means every account. */
  accountIds: string[];
  failureCount: number;
  lastFiredAt: string | null;
}

export interface ZernioWebhookHealth {
  ok: boolean;
  found: boolean;
  isOfflineDemo?: boolean;
  webhookId?: string;
  active?: boolean;
  accountFilterOk?: boolean;
  /** The webhook is subscribed to incoming messages. */
  receivesMessages?: boolean;
  /** Left out when no secret was given to compare, or Zernio did not return the one it uses. */
  secretOk?: boolean;
  failureCount?: number;
  lastFiredAt?: string | null;
  error?: string;
}

export type ZernioConnectResult =
  | { ok: true; action: "created" | "updated" | "local_demo"; webhookId?: string }
  | { ok: false; error: string };

interface RawAccount {
  _id?: string;
  id?: string;
  platform?: string;
  displayName?: string;
  username?: string;
  isActive?: boolean;
  needsReconnection?: boolean;
  metadata?: { verifiedName?: string; displayPhoneNumber?: string } | null;
}

interface RawWebhook {
  _id?: string;
  name?: string;
  url?: string;
  secret?: string;
  events?: string[];
  isActive?: boolean;
  accountIds?: string[];
  failureCount?: number;
  lastFiredAt?: string;
}

/**
 * Minimal Zernio WhatsApp client. With an empty or placeholder key it never uses the network for
 * sends, so local development works offline.
 */
export class ZernioWhatsAppClient {
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    apiKey: string,
    fetchImpl: typeof fetch = globalThis.fetch,
    private readonly timeoutMs = 15_000,
  ) {
    this.apiKey = apiKey.trim();
    // Workers reject `fetch` called as a method of another object, so never call it on `this`.
    this.fetchImpl = (input, init) => fetchImpl(input, init);
  }

  /** Best effort: a failed typing indicator never blocks a reply. */
  async sendTypingIndicator(conversationId: string, accountId: string): Promise<void> {
    if (this.isPlaceholderKey()) return;
    try {
      await this.withTimeout(async (signal) => {
        const response = await this.post(conversationId, "typing", { accountId }, signal);
        await response.body?.cancel();
      });
    } catch (error) {
      console.warn("Zernio typing indicator failed:", error instanceof Error ? error.message : error);
    }
  }

  /** Sends a message and returns its id. Reuse `idempotencyKey` when retrying the same send. */
  async sendConversationMessage(
    conversationId: string,
    body: Record<string, unknown>,
    idempotencyKey: string = crypto.randomUUID(),
  ): Promise<string> {
    if (this.isPlaceholderKey()) return `local_msg_${crypto.randomUUID()}`;
    return this.withTimeout(async (signal) => {
      const response = await this.post(conversationId, "messages", body, signal, {
        "Idempotency-Key": idempotencyKey,
      });
      const text = await response.text();
      if (!response.ok) throw new Error(this.describeFailure("send", response.status, text));
      return parseMessageId(text) ?? crypto.randomUUID();
    });
  }

  async downloadAttachment(url: string): Promise<{ bytes: ArrayBuffer; contentType: string }> {
    return this.withTimeout(async (signal) => {
      // Only Zernio's own media endpoint needs the key; other hosts must never receive it.
      const authorize = !this.isPlaceholderKey() && isZernioUrl(url);
      const response = await this.fetchImpl(url, {
        headers: authorize ? { Authorization: `Bearer ${this.apiKey}` } : {},
        redirect: "manual",
        signal,
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(this.describeFailure("attachment download", response.status, text));
      }
      return {
        bytes: await response.arrayBuffer(),
        contentType: response.headers.get("Content-Type") ?? "application/octet-stream",
      };
    });
  }

  async listWhatsAppAccounts(includeSandbox = false): Promise<ZernioAccount[]> {
    if (this.isPlaceholderKey()) {
      return [
        {
          id: "acc_local_placeholder",
          name: "Demo WhatsApp Business (+60 12-000 0000 · Local Preview)",
          active: true,
          phone: "+60120000000",
        },
      ];
    }
    const query = `platform=whatsapp${includeSandbox ? "&includeSandbox=true" : ""}`;
    const result = await this.requestJson<{ accounts?: RawAccount[] }>("GET", `/accounts?${query}`);
    return (result?.accounts ?? [])
      .filter((account) => account.platform === "whatsapp")
      .map((account) => {
        const id = String(account._id ?? account.id ?? "");
        const phone = account.metadata?.displayPhoneNumber;
        return {
          id,
          name:
            account.displayName || account.metadata?.verifiedName || account.username || phone || id,
          active: account.isActive !== false && account.needsReconnection !== true,
          ...(phone ? { phone } : {}),
        };
      });
  }

  async listWebhooks(): Promise<ZernioWebhookInfo[]> {
    return (await this.listRawWebhooks()).map(describeWebhook);
  }

  async getWebhookHealth(
    targetWebhookUrl: string,
    accountId?: string,
    secret?: string,
  ): Promise<ZernioWebhookHealth> {
    if (this.isPlaceholderKey()) {
      return {
        ok: true,
        isOfflineDemo: true,
        found: true,
        webhookId: "wh_local_demo",
        active: true,
        accountFilterOk: true,
        failureCount: 0,
        lastFiredAt: new Date().toISOString(),
      };
    }
    try {
      const raw = await this.findWebhook(targetWebhookUrl);
      if (!raw) return { ok: true, found: false };
      const webhook = describeWebhook(raw);
      const { accountIds } = webhook;
      return {
        ok: true,
        found: true,
        webhookId: webhook.id,
        active: webhook.isActive,
        accountFilterOk: !accountId || accountIds.length === 0 || accountIds.includes(accountId),
        receivesMessages: webhook.events.includes("message.received"),
        ...(secret && raw.secret ? { secretOk: raw.secret === secret } : {}),
        failureCount: webhook.failureCount,
        lastFiredAt: webhook.lastFiredAt,
      };
    } catch (error) {
      return { ok: false, found: false, error: errorMessage(error) };
    }
  }

  /** Points Zernio's message webhooks for one number at this app, reusing a webhook with its URL. */
  async connectWebhook(params: {
    webhookUrl: string;
    secret: string;
    accountId: string;
    name?: string;
  }): Promise<ZernioConnectResult> {
    const { webhookUrl, secret, accountId, name = "wa-zernio-pi-crm" } = params;
    if (this.isPlaceholderKey()) {
      return { ok: true, action: "local_demo", webhookId: "wh_local_demo" };
    }
    if (!webhookUrl.startsWith("https://")) {
      return { ok: false, error: "Webhook URL must use https:// for live Zernio delivery." };
    }
    try {
      const existing = await this.findWebhook(webhookUrl);
      const result = await this.requestJson<{ webhook?: RawWebhook }>(
        existing ? "PUT" : "POST",
        "/webhooks/settings",
        {
          ...(existing ? { webhookId: existing._id } : {}),
          name,
          url: webhookUrl,
          secret,
          events: WEBHOOK_EVENTS,
          isActive: true,
          accountIds: [accountId],
        },
      );
      return {
        ok: true,
        action: existing ? "updated" : "created",
        webhookId: result?.webhook?._id ?? existing?._id,
      };
    } catch (error) {
      const message = errorMessage(error);
      return { ok: false, error: secret ? message.replaceAll(secret, "[redacted]") : message };
    }
  }

  /** These carry the signing secret, so they must never leave this class. */
  private async listRawWebhooks(): Promise<RawWebhook[]> {
    if (this.isPlaceholderKey()) return [];
    const result = await this.requestJson<{ webhooks?: RawWebhook[] }>("GET", "/webhooks/settings");
    return result?.webhooks ?? [];
  }

  private async findWebhook(url: string): Promise<RawWebhook | undefined> {
    const target = normalizeUrl(url);
    return (await this.listRawWebhooks()).find(
      (webhook) => normalizeUrl(webhook.url ?? "") === target,
    );
  }

  private requestJson<T>(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T | null> {
    return this.withTimeout(async (signal) => {
      const response = await this.fetchImpl(`${API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body && JSON.stringify(body),
        redirect: "manual",
        signal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(this.describeFailure(`${method} ${path}`, response.status, text));
      }
      return JSON.parse(text) as T | null;
    });
  }

  private isPlaceholderKey(): boolean {
    return (
      !this.apiKey ||
      this.apiKey.startsWith("zrn_local_placeholder") ||
      this.apiKey.startsWith("zrn_replace_me")
    );
  }

  private redact(text: string): string {
    return this.apiKey ? text.replaceAll(this.apiKey, "[redacted]") : text;
  }

  private describeFailure(action: string, status: number, text: string): string {
    return `Zernio ${action} failed (${status}): ${this.redact(text).slice(0, MAX_ERROR_CHARS)}`;
  }

  private post(
    conversationId: string,
    action: "messages" | "typing",
    body: Record<string, unknown>,
    signal: AbortSignal,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const url = `${API_BASE}/inbox/conversations/${encodeURIComponent(conversationId)}/${action}`;
    return this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal,
    });
  }

  /** Bounds the whole exchange, body included, and keeps the key out of every thrown error. */
  private async withTimeout<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await work(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`Zernio request timed out after ${this.timeoutMs}ms`);
      }
      throw new Error(this.redact(error instanceof Error ? error.message : String(error)));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Picked field by field, because the raw object carries the signing secret. */
function describeWebhook(webhook: RawWebhook): ZernioWebhookInfo {
  return {
    id: webhook._id ?? "",
    name: webhook.name ?? "",
    url: webhook.url ?? "",
    events: webhook.events ?? [],
    isActive: webhook.isActive !== false,
    accountIds: webhook.accountIds ?? [],
    failureCount: webhook.failureCount ?? 0,
    lastFiredAt: webhook.lastFiredAt ?? null,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeUrl(url: string): string {
  if (!URL.canParse(url)) return url.trim();
  const { origin, pathname, search } = new URL(url);
  return origin + pathname.replace(/\/+$/, "") + search;
}

function isZernioUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return protocol === "https:" && (hostname === "zernio.com" || hostname.endsWith(".zernio.com"));
}

function parseMessageId(text: string): string | undefined {
  try {
    const result = JSON.parse(text) as {
      data?: { messageId?: unknown };
      messageId?: unknown;
      id?: unknown;
    } | null;
    const id = result?.data?.messageId ?? result?.messageId ?? result?.id;
    return id == null ? undefined : String(id);
  } catch {
    return undefined;
  }
}
