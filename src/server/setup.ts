import { and, eq, max } from "drizzle-orm";
import { type AgentProfile, ensureDefaultAgentProfile, getDb } from "../db/client";
import * as schema from "../db/schema";
import { buildModelCollection, hasLiveModelCredentials } from "./pi/models";
import {
  isPlaceholderSecret,
  resolveEffectiveEnv,
  saveWorkspaceSecret,
  type SecretKeyName,
} from "./settings-crypto";
import {
  type ZernioConnectResult,
  type ZernioWebhookHealth,
  ZernioWhatsAppClient,
} from "./zernio/client";

/**
 * The rules for connecting a number and changing who the AI answers. The app and MCP both go
 * through this file, so neither can skip a check.
 */

const PAUSE_KEY = "global:ai_paused";
/** Written by the conversation agent after a real Test reply from the primary model. */
const LAST_TEST_KEY = "setup:last_test";
const WEBHOOK_PATH = "/api/webhooks/zernio";
const MAX_TEST_PHONES = 50;
const CLOCK_SKEW_MS = 5 * 60_000;

export const MODEL_PROVIDERS = [
  "opencode-go",
  "opencode",
  "anthropic",
  "openai",
  "google",
  "cloudflare",
] as const;

const PROVIDER_KEYS: Record<string, SecretKeyName> = {
  "opencode-go": "OPENCODE_API_KEY",
  opencode: "OPENCODE_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GEMINI_API_KEY",
};

export type OperatingMode = AgentProfile["operatingMode"];

/** An error whose message is written for the owner and holds no secrets. */
export class SetupError extends Error {}

export interface SetupReadiness {
  zernioReady: boolean;
  whatsappConnected: boolean;
  /** Zernio confirmed the webhook for the settings in use now. */
  webhookReady: boolean;
  webhookVerifiedAt: number | null;
  /** The selected model answered a real Test message with the settings in use now. */
  aiReady: boolean;
  aiVerifiedAt: number | null;
  lastTestAt: number | null;
  lastInboundAt: number | null;
  canGoLive: boolean;
  blockers: string[];
}

// Addresses

/** This app's public origin. The request's own origin is used only in local development. */
export function appOrigin(env: Env, requestOrigin: string): string {
  const configured = env.PUBLIC_APP_URL?.trim() ?? "";
  if (!URL.canParse(configured)) return requestOrigin;
  const { hostname, origin } = new URL(configured);
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? requestOrigin : origin;
}

export function webhookUrlFor(baseUrl: string | null | undefined, origin: string): string {
  return (baseUrl?.trim() || origin).replace(/\/+$/, "") + WEBHOOK_PATH;
}

export function assertWebUrl(url: string): void {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    throw new SetupError("The public URL must be a full address, such as https://crm.example.com.");
  }
}

// Validation

/** Returns unique `+<digits>` numbers. Blank entries are skipped; anything else invalid throws. */
export function parseTestPhones(phones: readonly unknown[]): string[] {
  const parsed = new Set<string>();
  for (const phone of phones) {
    const text = typeof phone === "string" ? phone.trim() : String(phone);
    if (!text) continue;
    const compact = text.replace(/[\s().-]/g, "");
    if (!/^\+[1-9]\d{7,14}$/.test(compact)) {
      throw new SetupError(
        `"${text.slice(0, 40)}" is not a full international phone number. Start with + and the country code, such as +60 12-345 6789.`,
      );
    }
    parsed.add(compact);
  }
  if (parsed.size > MAX_TEST_PHONES) {
    throw new SetupError(`Test mode allows up to ${MAX_TEST_PHONES} phone numbers.`);
  }
  return [...parsed];
}

function storedPhones(testPhonesJson: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(testPhonesJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** An unknown model would otherwise be replaced by the Workers AI fallback without notice. */
export function assertKnownModel(env: Env, provider: string, modelId: string): void {
  const known = (MODEL_PROVIDERS as readonly string[]).includes(provider);
  const resolved = known && modelId ? buildModelCollection(env).resolveModel(provider, modelId) : null;
  if (resolved?.provider !== provider || resolved.id !== modelId) {
    throw new SetupError(
      `${provider || "The provider"} has no model called ${modelId || "(blank)"}. Send a matching provider and model.`,
    );
  }
}

// Proofs

/**
 * Proofs are kept as rows in `workspace_secrets` whose names are not credential names, so every
 * credential reader skips them. D1 is used because KV can serve a stale proof for a minute.
 * `cipher_text` holds a keyed fingerprint of the settings the proof is about.
 */
type ProofName = "proof:webhook" | "proof:config";

async function readProof(env: Env, name: ProofName) {
  const row = await getDb(env.DB).query.workspaceSecrets.findFirst({
    where: eq(schema.workspaceSecrets.keyName, name),
  });
  return row ? { fingerprint: row.cipherText, at: row.updatedAt } : null;
}

async function writeProof(env: Env, name: ProofName, fingerprint: string): Promise<number> {
  const row = { cipherText: fingerprint, maskedPreview: "", updatedAt: Date.now() };
  await getDb(env.DB)
    .insert(schema.workspaceSecrets)
    .values({ keyName: name, ...row })
    .onConflictDoUpdate({ target: schema.workspaceSecrets.keyName, set: row });
  return row.updatedAt;
}

async function clearProof(env: Env, name: ProofName): Promise<void> {
  await getDb(env.DB).delete(schema.workspaceSecrets).where(eq(schema.workspaceSecrets.keyName, name));
}

async function fingerprintOf(env: Env, parts: string[]): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`wa-crm-setup-proof-v1:${env.ADMIN_PASSCODE ?? ""}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The connection settings in use now. Holds secrets: never return it to a caller. */
async function readConnection(env: Env, origin: string) {
  const effective = await resolveEffectiveEnv(env.DB, env);
  const valueOf = (name: SecretKeyName) =>
    String((effective as unknown as Record<string, unknown>)[name] ?? "").trim();
  return {
    effective,
    valueOf,
    apiKey: valueOf("ZERNIO_API_KEY"),
    accountId: valueOf("ZERNIO_DEFAULT_ACCOUNT_ID"),
    secret: valueOf("ZERNIO_WEBHOOK_SECRET"),
    webhookUrl: webhookUrlFor(valueOf("PUBLIC_WEBHOOK_BASE_URL"), origin),
  };
}
type Connection = Awaited<ReturnType<typeof readConnection>>;

const webhookFingerprint = (env: Env, { apiKey, accountId, secret, webhookUrl }: Connection) =>
  fingerprintOf(env, ["webhook", apiKey, accountId, secret, webhookUrl]);

/**
 * When the settings in use now were first seen. A test message received before that ran on other
 * settings and proves nothing. Call this after every change, so the time is as early as possible.
 */
async function configInUseSince(
  env: Env,
  connection: Connection,
  profile: AgentProfile,
): Promise<number> {
  const { apiKey, accountId, secret, webhookUrl, valueOf } = connection;
  const { primaryProvider, primaryModel } = profile;
  const providerKey = PROVIDER_KEYS[primaryProvider];
  const fingerprint = await fingerprintOf(env, [
    "config",
    apiKey,
    accountId,
    secret,
    webhookUrl,
    primaryProvider,
    primaryModel,
    providerKey ? valueOf(providerKey) : "",
  ]);
  const proof = await readProof(env, "proof:config");
  return proof?.fingerprint === fingerprint ? proof.at : writeProof(env, "proof:config", fingerprint);
}

async function noteConfigChange(env: Env, origin: string): Promise<void> {
  await configInUseSince(
    env,
    await readConnection(env, origin),
    await ensureDefaultAgentProfile(env.DB),
  );
}

/** When the last real Test reply was sent, if it was made with exactly these settings. */
async function readTestProof(
  env: Env,
  connection: Connection,
  profile: AgentProfile,
): Promise<number | null> {
  const since = await configInUseSince(env, connection, profile);
  let proof: Record<string, unknown> | null;
  try {
    proof = JSON.parse((await env.CACHE_KV.get(LAST_TEST_KEY)) ?? "null");
  } catch {
    return null;
  }
  if (!proof || typeof proof !== "object") return null;
  const { accountId, phone, provider, model, receivedAt, repliedAt } = proof;
  const digits = (value: unknown) => String(value).replace(/\D/g, "");
  const valid =
    accountId === connection.accountId &&
    provider === profile.primaryProvider &&
    model === profile.primaryModel &&
    typeof phone === "string" &&
    digits(phone) !== "" &&
    storedPhones(profile.testPhonesJson).some((allowed) => digits(allowed) === digits(phone)) &&
    typeof receivedAt === "number" &&
    typeof repliedAt === "number" &&
    receivedAt >= since &&
    repliedAt >= receivedAt &&
    repliedAt <= Date.now() + CLOCK_SKEW_MS;
  return valid ? repliedAt : null;
}

// Readiness

/** Uses the last webhook check, without calling Zernio. */
export async function readSetupReadiness(
  env: Env,
  origin: string,
  profile: AgentProfile,
): Promise<SetupReadiness> {
  const connection = await readConnection(env, origin);
  const { apiKey, accountId, effective } = connection;
  const zernioReady = !isPlaceholderSecret(apiKey);
  const whatsappConnected = zernioReady && !isPlaceholderSecret(accountId);
  const [webhookProof, fingerprint, testedAt, [inbound]] = await Promise.all([
    readProof(env, "proof:webhook"),
    webhookFingerprint(env, connection),
    readTestProof(env, connection, profile),
    getDb(env.DB)
      .select({ at: max(schema.contacts.lastInboundAt) })
      .from(schema.contacts)
      .where(eq(schema.contacts.zernioAccountId, accountId)),
  ]);
  const webhookVerifiedAt =
    whatsappConnected && webhookProof?.fingerprint === fingerprint ? webhookProof.at : null;
  const hasModelKey = hasLiveModelCredentials(effective, profile.primaryProvider);
  const aiVerifiedAt = whatsappConnected && hasModelKey ? testedAt : null;

  const blockers: string[] = [];
  if (!zernioReady) blockers.push("Add your Zernio API key.");
  else if (!whatsappConnected) blockers.push("Choose the WhatsApp number to connect.");
  else if (!webhookVerifiedAt) {
    blockers.push("Connect the webhook, or check it again, so Zernio confirms messages reach this app.");
  }
  if (!hasModelKey) {
    blockers.push(`Add a working API key for the selected AI provider (${profile.primaryProvider}).`);
  }
  if (!aiVerifiedAt) {
    blockers.push(
      `In Test mode, send a WhatsApp message from a number on your Test list and get a reply from ${profile.primaryModel}. Simulated and fallback replies do not count.`,
    );
  }
  return {
    zernioReady,
    whatsappConnected,
    webhookReady: webhookVerifiedAt !== null,
    webhookVerifiedAt,
    aiReady: aiVerifiedAt !== null,
    aiVerifiedAt,
    lastTestAt: aiVerifiedAt,
    lastInboundAt: inbound?.at ?? null,
    canGoLive: blockers.length === 0,
    blockers,
  };
}

/** Asks Zernio about the webhook and remembers the answer. `registered`: it was saved just now. */
async function checkConnection(
  env: Env,
  connection: Connection,
  registered = false,
): Promise<{ health: ZernioWebhookHealth; verified: boolean }> {
  const { apiKey, accountId, secret, webhookUrl } = connection;
  const health = await new ZernioWhatsAppClient(apiKey).getWebhookHealth(
    webhookUrl,
    accountId || undefined,
    secret || undefined,
  );
  // Zernio could not be asked, which says nothing about an earlier confirmation.
  if (!health.ok) return { health, verified: false };

  const fingerprint = await webhookFingerprint(env, connection);
  // When Zernio does not show the secret, only a registration made with it proves they match.
  const secretOk =
    health.secretOk ??
    (registered || (await readProof(env, "proof:webhook"))?.fingerprint === fingerprint);
  const verified =
    health.found &&
    !health.isOfflineDemo &&
    ![apiKey, accountId, secret].some(isPlaceholderSecret) &&
    webhookUrl.startsWith("https://") &&
    health.active === true &&
    health.accountFilterOk === true &&
    health.receivesMessages === true &&
    health.failureCount === 0 &&
    secretOk;
  if (verified) await writeProof(env, "proof:webhook", fingerprint);
  else await clearProof(env, "proof:webhook");
  return { health, verified };
}

/** With `baseUrl`, only looks at another address and leaves the remembered result alone. */
export async function checkWebhook(
  env: Env,
  origin: string,
  baseUrl?: string,
): Promise<{ health: ZernioWebhookHealth; verified: boolean; webhookUrl: string }> {
  const connection = await readConnection(env, origin);
  if (baseUrl) {
    assertWebUrl(baseUrl);
    const webhookUrl = webhookUrlFor(baseUrl, origin);
    if (webhookUrl !== connection.webhookUrl) {
      const health = await new ZernioWhatsAppClient(connection.apiKey).getWebhookHealth(
        webhookUrl,
        connection.accountId || undefined,
        connection.secret || undefined,
      );
      return { health, verified: false, webhookUrl };
    }
  }
  return { ...(await checkConnection(env, connection)), webhookUrl: connection.webhookUrl };
}

// Changes

/** A saved Live mode counts as off while the global pause is on. */
async function modeInEffect(env: Env, profile: AgentProfile): Promise<OperatingMode> {
  return (await env.CACHE_KV.get(PAUSE_KEY)) === "true" ? "off" : profile.operatingMode;
}

/** While Live, another number's customers would get AI replies that nobody tested or confirmed. */
async function assertNumberMayChange(
  env: Env,
  before: { accountId: string; secret: string },
  after: { accountId: string; secret: string },
): Promise<void> {
  if (isPlaceholderSecret(after.accountId) || isPlaceholderSecret(after.secret)) return;
  if (after.accountId === before.accountId && !isPlaceholderSecret(before.secret)) return;
  if ((await modeInEffect(env, await ensureDefaultAgentProfile(env.DB))) === "live") {
    throw new SetupError(
      "Auto-reply is Live. Switch it to Off or Test before connecting a different number, so its customers do not get untested replies.",
    );
  }
}

/** Saves credentials after validating all of them. The MCP token has its own functions. */
export async function saveCredentials(
  env: Env,
  origin: string,
  changes: Partial<Record<SecretKeyName, string | null>>,
): Promise<void> {
  const entries = Object.entries(changes).filter(([, value]) => value !== undefined) as [
    SecretKeyName,
    string | null,
  ][];
  for (const [keyName, value] of entries) {
    if (keyName === "MCP_BEARER_TOKEN") {
      throw new SetupError(
        "The assistant token cannot be typed in. Generate, rotate or revoke it instead.",
      );
    }
    if (value !== null && typeof value !== "string") {
      throw new SetupError(`${keyName} must be text.`);
    }
  }
  const baseUrl = changes.PUBLIC_WEBHOOK_BASE_URL?.trim();
  if (baseUrl) assertWebUrl(baseUrl);

  const before = await readConnection(env, origin);
  const next = (keyName: SecretKeyName, current: string) => {
    const value = changes[keyName];
    if (value === undefined) return current;
    // Clearing a saved value brings the environment's own back.
    return value?.trim() || String((env as unknown as Record<string, unknown>)[keyName] ?? "").trim();
  };
  await assertNumberMayChange(env, before, {
    accountId: next("ZERNIO_DEFAULT_ACCOUNT_ID", before.accountId),
    secret: next("ZERNIO_WEBHOOK_SECRET", before.secret),
  });

  for (const [keyName, value] of entries) {
    await saveWorkspaceSecret(env.DB, env, keyName, value);
  }
  await noteConfigChange(env, origin);
}

/** Registers the webhook first. If Zernio refuses, the saved connection stays as it was. */
export async function connectWhatsAppNumber(
  env: Env,
  origin: string,
  input: { accountId: string; accountName?: string; publicBaseUrl?: string; webhookSecret?: string },
): Promise<{
  connection: ZernioConnectResult;
  webhookUrl: string;
  health: ZernioWebhookHealth;
  verified: boolean;
}> {
  const accountId = input.accountId.trim();
  if (!accountId) throw new SetupError("Select a WhatsApp Business number before connecting.");
  const baseUrl = input.publicBaseUrl?.trim();
  if (baseUrl) assertWebUrl(baseUrl);

  const before = await readConnection(env, origin);
  let secret = input.webhookSecret?.trim() || before.secret;
  if (isPlaceholderSecret(secret)) secret = generateWebhookSecret();
  await assertNumberMayChange(env, before, { accountId, secret });

  const webhookUrl = baseUrl ? webhookUrlFor(baseUrl, origin) : before.webhookUrl;
  const connection = await new ZernioWhatsAppClient(before.apiKey).connectWebhook({
    webhookUrl,
    secret,
    accountId,
  });
  if (!connection.ok) {
    const health = { ok: false, found: false, error: connection.error };
    return { connection, webhookUrl, health, verified: false };
  }

  if (secret !== before.secret) {
    await saveWorkspaceSecret(env.DB, env, "ZERNIO_WEBHOOK_SECRET", secret);
  }
  await saveWorkspaceSecret(env.DB, env, "ZERNIO_DEFAULT_ACCOUNT_ID", accountId);
  // Clearing a missing name keeps the previous number's name from sticking to this one.
  await saveWorkspaceSecret(
    env.DB,
    env,
    "ZERNIO_DEFAULT_ACCOUNT_NAME",
    input.accountName?.trim() || null,
  );
  if (baseUrl) await saveWorkspaceSecret(env.DB, env, "PUBLIC_WEBHOOK_BASE_URL", baseUrl);
  await noteConfigChange(env, origin);
  const checked = await checkConnection(env, await readConnection(env, origin), true);
  return { connection, webhookUrl, ...checked };
}

function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `whsec_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** Without `operatingMode`, neither the mode nor the global pause changes. */
export async function updateConcierge(
  env: Env,
  origin: string,
  changes: Partial<Omit<AgentProfile, "id" | "isPublished" | "updatedAt" | "testPhonesJson">> & {
    testPhones?: readonly unknown[];
  },
  confirmLive = false,
): Promise<AgentProfile> {
  const { testPhones, operatingMode: mode, ...fields } = changes;
  const db = getDb(env.DB);
  const current = await ensureDefaultAgentProfile(env.DB);
  const inEffect = await modeInEffect(env, current);
  const resulting = mode ?? inEffect;

  let testPhonesJson = current.testPhonesJson;
  // Old lists may hold local numbers. Resending one unchanged must not stop the owner turning AI off.
  if (testPhones && (resulting === "test" || JSON.stringify(testPhones) !== testPhonesJson)) {
    testPhonesJson = JSON.stringify(parseTestPhones(testPhones));
  }
  if (resulting === "test" && (mode || testPhones)) {
    if (parseTestPhones(storedPhones(testPhonesJson)).length === 0) {
      throw new SetupError(
        "Test mode needs at least one phone number, with its country code, such as +60 12-345 6789.",
      );
    }
  }

  const next: AgentProfile = {
    ...current,
    ...fields,
    testPhonesJson,
    operatingMode: mode ?? current.operatingMode,
    updatedAt: Math.max(Date.now(), current.updatedAt + 1),
  };
  const modelChanged =
    next.primaryProvider !== current.primaryProvider || next.primaryModel !== current.primaryModel;
  if (modelChanged) assertKnownModel(env, next.primaryProvider, next.primaryModel);
  if (
    next.fallbackProvider !== current.fallbackProvider ||
    next.fallbackModel !== current.fallbackModel
  ) {
    assertKnownModel(env, next.fallbackProvider, next.fallbackModel);
  }

  const goingLive = mode === "live" && inEffect !== "live";
  if (goingLive) {
    if (confirmLive !== true) {
      throw new SetupError(
        "Going Live lets the AI answer every customer. Confirm that you want this, then save again.",
      );
    }
    if (modelChanged) {
      throw new SetupError("Save the new model first, test it from your own phone, then go Live.");
    }
    const { verified } = await checkWebhook(env, origin);
    const { blockers } = await readSetupReadiness(env, origin, next);
    if (!verified && blockers.length === 0) {
      blockers.push("Zernio could not confirm the webhook just now. Try again in a minute.");
    }
    if (blockers.length > 0) throw new SetupError(`Not ready to go Live. ${blockers.join(" ")}`);
  }

  const { id, ...values } = next;
  const byId = eq(schema.agentProfiles.id, id);
  // The checks above take time. If someone paused or edited meanwhile, that must win over this save.
  // Turning the AI off never loses.
  const saved = await db
    .update(schema.agentProfiles)
    .set(values)
    .where(
      mode === "off" ? byId : and(byId, eq(schema.agentProfiles.updatedAt, current.updatedAt)),
    )
    .returning();
  if (saved.length === 0) {
    throw new SetupError("These settings changed while saving. Reload, check them and try again.");
  }
  if (mode) await env.CACHE_KV.put(PAUSE_KEY, mode === "off" ? "true" : "false");
  if (modelChanged) await noteConfigChange(env, origin);
  return saved[0];
}

/** Always wins: it has no checks, and either half alone already stops replies. */
export async function pauseConcierge(env: Env): Promise<AgentProfile> {
  const current = await ensureDefaultAgentProfile(env.DB);
  const updatedAt = Math.max(Date.now(), current.updatedAt + 1);
  const results = await Promise.allSettled([
    getDb(env.DB)
      .update(schema.agentProfiles)
      .set({ operatingMode: "off", updatedAt })
      .where(eq(schema.agentProfiles.id, current.id)),
    env.CACHE_KV.put(PAUSE_KEY, "true"),
  ]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
  return { ...current, operatingMode: "off", updatedAt };
}

