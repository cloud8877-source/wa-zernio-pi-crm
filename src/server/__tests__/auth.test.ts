import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE_NAME,
  authConfigProblem,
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

  it("fails closed when the passcode or the public URL is missing, even locally", async () => {
    const url = "https://crm.example.com";
    for (const broken of [
      {},
      { PUBLIC_APP_URL: url },
      { ADMIN_PASSCODE: "  ", PUBLIC_APP_URL: url },
      { PUBLIC_APP_URL: "http://localhost:5173" },
      { ADMIN_PASSCODE: "s3cret-pass" },
      { ADMIN_PASSCODE: "s3cret-pass", PUBLIC_APP_URL: " " },
      { ADMIN_PASSCODE: "s3cret-pass", PUBLIC_APP_URL: "not a url" },
    ]) {
      expect(resolveAdminPasscode(broken)).toBe("");
      expect(authConfigProblem(broken)).toMatch(/ADMIN_PASSCODE|PUBLIC_APP_URL/);
      for (const guess of ["", "dev-passcode", "s3cret-pass"]) {
        expect(await verifyPasscode(guess, broken)).toBe(false);
      }
      const cookie = (await createAdminSessionCookie(env)).split(";")[0];
      expect(await verifyAdminSession(requestWith(cookie), broken)).toBe(false);
    }
  });

  it.each(["change-me", "dev-passcode", " change-me "])(
    "accepts the published passcode %j only on a loopback URL",
    async (ADMIN_PASSCODE) => {
      const local = { ADMIN_PASSCODE, PUBLIC_APP_URL: "http://localhost:5173" };
      const cookie = (await createAdminSessionCookie(local)).split(";")[0];
      for (const PUBLIC_APP_URL of [local.PUBLIC_APP_URL, "http://127.0.0.1:4173", "http://[::1]:5173"]) {
        const env = { ADMIN_PASSCODE, PUBLIC_APP_URL };
        expect(authConfigProblem(env)).toBeNull();
        expect(await verifyPasscode(ADMIN_PASSCODE.trim(), env)).toBe(true);
        expect(await verifyAdminSession(requestWith(cookie), env)).toBe(true);
      }
      for (const PUBLIC_APP_URL of [
        "https://crm.example.com",
        "http://192.168.1.5:5173",
        "https://localhost.example.com",
        "https://example.com/?next=localhost",
      ]) {
        const env = { ADMIN_PASSCODE, PUBLIC_APP_URL };
        expect(authConfigProblem(env)).toContain("public example value");
        expect(await verifyPasscode(ADMIN_PASSCODE.trim(), env)).toBe(false);
        // Anyone can sign a session with a published passcode, so a valid signature is not enough.
        expect(await verifyAdminSession(requestWith(cookie), env)).toBe(false);
        await expect(createSessionToken(env)).rejects.toThrow("public example value");
      }
    },
  );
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
