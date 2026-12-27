export const SESSION_COOKIE_NAME = "wa_crm_session";

/** Published in this repository, so they protect nothing outside local development. */
const DEMO_PASSCODES = ["change-me", "dev-passcode"];
const SESSION_DOMAIN = "wa-crm-session-v1";
const SESSION_TTL_MS = 7 * 24 * 3600_000;

export interface AuthEnv {
  ADMIN_PASSCODE?: string;
  PUBLIC_APP_URL?: string;
}

const encoder = new TextEncoder();

function isWebUrl(url: string | undefined): boolean {
  const trimmed = url?.trim() ?? "";
  return /^https?:\/\//i.test(trimmed) && URL.canParse(trimmed);
}

export function isLoopbackUrl(url: string | undefined): boolean {
  const trimmed = url?.trim() ?? "";
  if (!URL.canParse(trimmed)) return false;
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(trimmed).hostname);
}

/** Why nobody can sign in, or `null` when the required settings are present and safe to use. */
export function authConfigProblem(env: AuthEnv): string | null {
  const missing = [
    ...(env.ADMIN_PASSCODE?.trim() ? [] : ["ADMIN_PASSCODE"]),
    ...(isWebUrl(env.PUBLIC_APP_URL) ? [] : ["PUBLIC_APP_URL"]),
  ];
  if (missing.length === 0) {
    return DEMO_PASSCODES.includes(env.ADMIN_PASSCODE?.trim() ?? "") && !isLoopbackUrl(env.PUBLIC_APP_URL)
      ? "Sign-in is turned off because ADMIN_PASSCODE is a public example value. Set a long, unique passcode."
      : null;
  }
  return `Sign-in is turned off until ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} set. For local development, copy .dev.vars.example to .dev.vars.`;
}

/**
 * Empty when `authConfigProblem` finds a problem, and then every check must fail. There is no built-in
 * development passcode: local setups use the one in `.dev.vars`.
 */
export function resolveAdminPasscode(env: AuthEnv): string {
  return authConfigProblem(env) ? "" : (env.ADMIN_PASSCODE?.trim() ?? "");
}

/** Compares SHA-256 digests, so timing reveals neither the content nor the length. */
async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all(
    [a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(s)))),
  );
  let diff = 0;
  for (let i = 0; i < digestA.length; i++) diff |= digestA[i] ^ digestB[i];
  return diff === 0;
}

async function signExpiry(expMs: string, passcode: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`${SESSION_DOMAIN}:${passcode}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(expMs)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyPasscode(input: string, env: AuthEnv): Promise<boolean> {
  const passcode = resolveAdminPasscode(env);
  if (!passcode) return false;
  return constantTimeEqual(input, passcode);
}

/** Returns `<expMs>.<hexHmac>`. Throws when auth is not fully configured. */
export async function createSessionToken(
  env: AuthEnv,
  nowMs = Date.now(),
  ttlMs = SESSION_TTL_MS,
): Promise<string> {
  const passcode = resolveAdminPasscode(env);
  if (!passcode) throw new Error(authConfigProblem(env) ?? "Sign-in is not configured");
  const expMs = String(nowMs + ttlMs);
  return `${expMs}.${await signExpiry(expMs, passcode)}`;
}

export async function verifySessionToken(
  token: string | null | undefined,
  env: AuthEnv,
  nowMs = Date.now(),
): Promise<boolean> {
  const passcode = resolveAdminPasscode(env);
  if (!passcode || !token) return false;
  const match = /^(\d{1,16})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return false;
  const [, expMs, signature] = match;
  if (Number(expMs) <= nowMs) return false;
  return constantTimeEqual(signature, await signExpiry(expMs, passcode));
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  for (const part of cookieHeader?.split(";") ?? []) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export async function verifyAdminSession(request: Request, env: AuthEnv): Promise<boolean> {
  return verifySessionToken(parseCookie(request.headers.get("Cookie"), SESSION_COOKIE_NAME), env);
}

export async function createAdminSessionCookie(
  env: AuthEnv,
  options?: { secure?: boolean },
): Promise<string> {
  const token = await createSessionToken(env);
  const secure = options?.secure || env.PUBLIC_APP_URL?.trim().startsWith("https://");
  const cookie = `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`;
  return secure ? `${cookie}; Secure` : cookie;
}

export function clearAdminSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/`;
}

export async function requireAdminRequest(request: Request, env: AuthEnv): Promise<void> {
  if (!(await verifyAdminSession(request, env))) throw new Error("Unauthorized");
}
