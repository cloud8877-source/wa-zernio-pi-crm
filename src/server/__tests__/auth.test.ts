import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE_NAME,
  clearAdminSessionCookie,
  createAdminSessionCookie,
  createSessionToken,
  parseCookie,
  requireAdminRequest,
  resolveAdminPasscode,
  verifyAdminSession,
  verifyPasscode,
  verifySessionToken,
} from "../auth";

const env = { ADMIN_PASSCODE: "s3cret-pass", PUBLIC_APP_URL: "https://crm.example.com" };
const unconfigured = { PUBLIC_APP_URL: "https://crm.example.com" };
const NOW = 1_800_000_000_000;

const requestWith = (cookie?: string) =>
  new Request("https://crm.example.com/admin", { headers: cookie ? { Cookie: cookie } : {} });

describe("passcode", () => {
  it("accepts only the configured passcode", async () => {
    expect(await verifyPasscode("s3cret-pass", env)).toBe(true);
    for (const wrong of ["", "s3cret-pasS", "s3cret", "s3cret-pass-longer", "dev-passcode"]) {
      expect(await verifyPasscode(wrong, env)).toBe(false);
    }
  });

  it("falls back to the dev passcode only for a missing or local app URL", async () => {
    for (const PUBLIC_APP_URL of [undefined, "http://localhost:5173", "http://127.0.0.1:4173"]) {
      expect(resolveAdminPasscode({ PUBLIC_APP_URL })).toEqual({
        passcode: "dev-passcode",
        usingDevFallback: true,
      });
    }
    expect(await verifyPasscode("dev-passcode", { PUBLIC_APP_URL: "http://localhost:5173" })).toBe(true);
  });

  it("fails closed when the passcode is missing on a non-local URL", async () => {
    for (const PUBLIC_APP_URL of [
      "https://crm.example.com",
      "https://localhost.example.com",
      "https://example.com/?next=localhost",
      "not a url",
    ]) {
      const broken = { ADMIN_PASSCODE: "  ", PUBLIC_APP_URL };
      expect(resolveAdminPasscode(broken)).toEqual({ passcode: "", usingDevFallback: false });
      expect(await verifyPasscode("", broken)).toBe(false);
      expect(await verifyPasscode("dev-passcode", broken)).toBe(false);
    }
    await expect(createSessionToken(unconfigured)).rejects.toThrow();
    const devToken = await createSessionToken({ PUBLIC_APP_URL: "http://localhost" }, NOW);
    expect(await verifySessionToken(devToken, unconfigured, NOW)).toBe(false);
  });
});

describe("session token", () => {
  it("is valid until it expires", async () => {
    const token = await createSessionToken(env, NOW, 1000);
    expect(await verifySessionToken(token, env, NOW + 999)).toBe(true);
    expect(await verifySessionToken(token, env, NOW + 1000)).toBe(false);
  });

  it("rejects tampered, foreign and malformed tokens", async () => {
    const token = await createSessionToken(env, NOW, 1000);
    const [exp, signature] = token.split(".");
    const flipped = (signature[0] === "0" ? "1" : "0") + signature.slice(1);
    const foreign = await createSessionToken({ ...env, ADMIN_PASSCODE: "other" }, NOW, 1000);
    for (const bad of [
      `${exp}.${flipped}`,
      `${Number(exp) + 60_000}.${signature}`,
      foreign,
      exp,
      `${exp}.`,
      "abc.def",
      "",
      null,
      undefined,
    ]) {
      expect(await verifySessionToken(bad, env, NOW)).toBe(false);
    }
  });
});

describe("cookies and requests", () => {
  it("parses a cookie by exact name", () => {
    const header = `x${SESSION_COOKIE_NAME}=no; theme=dark; ${SESSION_COOKIE_NAME}=1.a=b`;
    expect(parseCookie(header, SESSION_COOKIE_NAME)).toBe("1.a=b");
    expect(parseCookie(header, "missing")).toBeNull();
    expect(parseCookie(null, SESSION_COOKIE_NAME)).toBeNull();
  });

  it("sets and clears the cookie with safe attributes", async () => {
    const attributes = "; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800";
    const local = { ...env, PUBLIC_APP_URL: "http://localhost:5173" };
    expect(await createAdminSessionCookie(env)).toContain(`${attributes}; Secure`);
    expect(await createAdminSessionCookie(local)).not.toContain("Secure");
    expect(await createAdminSessionCookie(local, { secure: true })).toContain("; Secure");
    expect(clearAdminSessionCookie()).toBe(
      `${SESSION_COOKIE_NAME}=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/`,
    );
  });

  it("lets through requests carrying an issued cookie and rejects the rest", async () => {
    const signedIn = requestWith((await createAdminSessionCookie(env)).split(";")[0]);
    expect(await verifyAdminSession(signedIn, env)).toBe(true);
    await expect(requireAdminRequest(signedIn, env)).resolves.toBeUndefined();

    for (const request of [requestWith(), requestWith(`${SESSION_COOKIE_NAME}=forged`)]) {
      expect(await verifyAdminSession(request, env)).toBe(false);
      await expect(requireAdminRequest(request, env)).rejects.toThrow("Unauthorized");
    }
  });
});
