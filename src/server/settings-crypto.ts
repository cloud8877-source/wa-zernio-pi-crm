import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { workspaceSecrets } from "../db/schema";
import { type AuthEnv, resolveAdminPasscode } from "./auth";

export const SECRET_KEY_NAMES = [
  "ZERNIO_API_KEY",
  "ZERNIO_DEFAULT_ACCOUNT_ID",
  "ZERNIO_DEFAULT_ACCOUNT_NAME",
  "ZERNIO_WEBHOOK_SECRET",
  "OPENCODE_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "MCP_BEARER_TOKEN",
  "PUBLIC_WEBHOOK_BASE_URL",
] as const;

export type SecretKeyName = (typeof SECRET_KEY_NAMES)[number];

/** Stored alongside the secrets, but safe to show in full. */
const PUBLIC_KEY_NAMES: readonly SecretKeyName[] = [
  "ZERNIO_DEFAULT_ACCOUNT_ID",
  "ZERNIO_DEFAULT_ACCOUNT_NAME",
  "PUBLIC_WEBHOOK_BASE_URL",
];
const MAX_PUBLIC_PREVIEW = 120;

export interface CredentialFieldStatus {
  keyName: SecretKeyName;
  source: "ui" | "env" | "unset";
  maskedPreview: string | null;
  isPlaceholder: boolean;
  updatedAt: number | null;
}

export interface CredentialsStatusSnapshot {
  keys: Record<SecretKeyName, CredentialFieldStatus>;
  defaultAccountId: string | null;
  defaultAccountName: string | null;
  publicWebhookBaseUrl: string | null;
  mcpConfigured: boolean;
  /** `null` without a token, and for a token from before scopes existed, which grants nothing. */
  mcpScope: McpScope | null;
}

/** What an assistant's token may do. See `SETUP_TOOLS` in `mcp/server.ts`. */
export type McpScope = "setup" | "full";

const PLACEHOLDER_PATTERN =
  /^(zrn|whsec|acc)_(local_placeholder|replace_me)|^oc_sk_replace_me|_(replace_me|placeholder)$/i;

export function isPlaceholderSecret(value: string | undefined | null): boolean {
  const trimmed = value?.trim();
  return !trimmed || PLACEHOLDER_PATTERN.test(trimmed);
}

export function maskSecret(value: string): string {
  return value.length <= 8 ? "••••••••" : `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

const encoder = new TextEncoder();

const toHex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

const sha256 = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));

/**
 * The key comes from the admin passcode, so changing the passcode makes saved values unreadable.
 * It does not depend on PUBLIC_APP_URL: losing that setting blocks sign-in, not saved credentials.
 */
async function encryptionKey(env: AuthEnv): Promise<CryptoKey> {
  const passcode = env.ADMIN_PASSCODE?.trim();
  if (!passcode) throw new Error("ADMIN_PASSCODE is not configured");
  const raw = await sha256(`${passcode}:wa-crm-secrets-v1`);
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecretValue(plain: string, env: AuthEnv): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(env),
    encoder.encode(plain),
  );
  return `${toHex(iv)}:${toHex(new Uint8Array(cipher))}`;
}

/** Returns `null` for a malformed value or one encrypted under another passcode. */
export async function decryptSecretValue(cipher: string, env: AuthEnv): Promise<string | null> {
  const match = /^([0-9a-f]{24}):((?:[0-9a-f]{2})+)$/.exec(cipher);
  if (!match) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromHex(match[1]) },
      await encryptionKey(env),
      fromHex(match[2]),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** Saves a value, or deletes it when it is blank or `null`. */
export async function saveWorkspaceSecret(
  d1: D1Database,
  env: AuthEnv,
  keyName: SecretKeyName,
  value: string | null,
): Promise<void> {
  const db = getDb(d1);
  const trimmed = value?.trim();
  if (!trimmed) {
    await db.delete(workspaceSecrets).where(eq(workspaceSecrets.keyName, keyName));
    return;
  }
  const row = {
    cipherText: await encryptSecretValue(trimmed, env),
    maskedPreview: previewOf(keyName, trimmed),
    updatedAt: Date.now(),
  };
  await db
    .insert(workspaceSecrets)
    .values({ keyName, ...row })
    .onConflictDoUpdate({ target: workspaceSecrets.keyName, set: row });
}

function previewOf(keyName: SecretKeyName, value: string): string {
  return PUBLIC_KEY_NAMES.includes(keyName)
    ? value.slice(0, MAX_PUBLIC_PREVIEW)
    : maskSecret(value);
}

interface StoredSecret {
  value: string;
  maskedPreview: string;
  updatedAt: number;
}

/** Every readable saved value. Rows that no longer decrypt are left out, as if never saved. */
async function readStoredSecrets(
  d1: D1Database,
  env: AuthEnv,
): Promise<Map<SecretKeyName, StoredSecret>> {
  let rows: (typeof workspaceSecrets.$inferSelect)[];
  try {
    rows = await getDb(d1).select().from(workspaceSecrets);
  } catch (error) {
    // The app must keep running on its environment variables until the migration is applied.
    if (isMissingTable(error)) return new Map();
    throw error;
  }
  const stored = new Map<SecretKeyName, StoredSecret>();
  await Promise.all(
    rows.map(async ({ keyName, cipherText, maskedPreview, updatedAt }) => {
      const known = SECRET_KEY_NAMES.find((name) => name === keyName);
      const value = known && (await decryptSecretValue(cipherText, env));
      if (known && value) stored.set(known, { value, maskedPreview, updatedAt });
    }),
  );
  return stored;
}

/** Drizzle wraps the database's own error in `cause`. */
function isMissingTable(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (/no such table/i.test(current.message)) return true;
  }
  return false;
}

function readEnvValue(env: object, keyName: SecretKeyName): string | undefined {
  const value = (env as Record<string, unknown>)[keyName];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** What is configured and where it comes from. Secret values are only ever masked. */
export async function getCredentialsStatus(
  d1: D1Database,
  env: Env,
): Promise<CredentialsStatusSnapshot> {
  const stored = await readStoredSecrets(d1, env);
  const valueOf = (keyName: SecretKeyName) =>
    stored.get(keyName)?.value ?? readEnvValue(env, keyName);

  const statusOf = (keyName: SecretKeyName): CredentialFieldStatus => {
    const saved = stored.get(keyName);
    const value = valueOf(keyName);
    return {
      keyName,
      source: saved ? "ui" : value ? "env" : "unset",
      maskedPreview: saved?.maskedPreview ?? (value ? previewOf(keyName, value) : null),
      isPlaceholder: isPlaceholderSecret(value),
      updatedAt: saved?.updatedAt ?? null,
    };
  };

  return {
    keys: Object.fromEntries(
      SECRET_KEY_NAMES.map((keyName) => [keyName, statusOf(keyName)]),
    ) as Record<SecretKeyName, CredentialFieldStatus>,
    defaultAccountId: valueOf("ZERNIO_DEFAULT_ACCOUNT_ID") ?? null,
    defaultAccountName: valueOf("ZERNIO_DEFAULT_ACCOUNT_NAME") ?? null,
    publicWebhookBaseUrl: valueOf("PUBLIC_WEBHOOK_BASE_URL") ?? null,
    mcpConfigured: stored.has("MCP_BEARER_TOKEN"),
    mcpScope: scopeOfToken(stored.get("MCP_BEARER_TOKEN")?.value),
  };
}

/** A copy of `env` in which saved values replace the environment's. Bindings are kept as they are. */
export async function resolveEffectiveEnv(d1: D1Database, env: Env): Promise<Env> {
  const stored = await readStoredSecrets(d1, env);
  const overlay = Object.fromEntries([...stored].map(([keyName, { value }]) => [keyName, value]));
  return { ...env, ...overlay };
}

/** The scope is part of the token itself, so the two can never be saved or rotated apart. */
function scopeOfToken(token: string | undefined): McpScope | null {
  const scope = /^mcp_(setup|full)_[0-9a-f]{48}$/.exec(token ?? "")?.[1];
  return (scope as McpScope | undefined) ?? null;
}

/**
 * `token` is present only when it was just generated; it cannot be read back later. An existing
 * token is kept, with the scope it already has, unless `rotate` is set.
 */
export async function getOrCreateMcpToken(
  d1: D1Database,
  env: AuthEnv,
  { rotate = false, scope = "setup" }: { rotate?: boolean; scope?: McpScope } = {},
): Promise<{
  token?: string;
  maskedPreview: string;
  configured: boolean;
  scope: McpScope | null;
}> {
  const existing = (await readStoredSecrets(d1, env)).get("MCP_BEARER_TOKEN");
  if (existing && !rotate) {
    const { maskedPreview, value } = existing;
    return { maskedPreview, configured: true, scope: scopeOfToken(value) };
  }

  const token = `mcp_${scope}_${toHex(crypto.getRandomValues(new Uint8Array(24)))}`;
  await saveWorkspaceSecret(d1, env, "MCP_BEARER_TOKEN", token);
  return { token, maskedPreview: maskSecret(token), configured: true, scope };
}

/**
 * What the request's token allows, or `null` when it must be refused. Only the generated token
 * counts: the admin passcode is for people and is never accepted here.
 */
export async function verifyMcpBearerRequest(request: Request, env: Env): Promise<McpScope | null> {
  const bearer = /^Bearer\s+(\S.*)$/i.exec(request.headers.get("Authorization")?.trim() ?? "")?.[1];
  if (!bearer || !resolveAdminPasscode(env)) return null;
  const token = (await readStoredSecrets(env.DB, env)).get("MCP_BEARER_TOKEN")?.value;
  return token && (await constantTimeEqual(bearer, token)) ? scopeOfToken(token) : null;
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < digestA.length; i++) diff |= digestA[i] ^ digestB[i];
  return diff === 0;
}
