import { beforeEach, describe, expect, it } from "vitest";
import {
  decryptSecretValue,
  encryptSecretValue,
  getCredentialsStatus,
  getOrCreateMcpToken,
  isPlaceholderSecret,
  maskSecret,
  resolveEffectiveEnv,
  saveWorkspaceSecret,
  verifyMcpBearerRequest,
} from "../settings-crypto";
import { createTestD1 } from "./test-d1";

const PASSCODE = { ADMIN_PASSCODE: "owner-pass", PUBLIC_APP_URL: "https://crm.example.com" };
const ZERNIO_KEY = "zrn_live_abcdef123456";
let d1: D1Database;
let env: Env;

beforeEach(() => {
  d1 = createTestD1();
  env = {
    ...PASSCODE,
    DB: d1,
    ZERNIO_API_KEY: "zrn_replace_me",
    ZERNIO_WEBHOOK_SECRET: "whsec_from_env",
  } as unknown as Env;
});

describe("encryption", () => {
  it("round-trips, and never encrypts the same value the same way twice", async () => {
    const first = await encryptSecretValue("sekrit ✓", PASSCODE);
    expect(first).toMatch(/^[0-9a-f]{24}:[0-9a-f]+$/);
    expect(first).not.toBe(await encryptSecretValue("sekrit ✓", PASSCODE));
    expect(await decryptSecretValue(first, PASSCODE)).toBe("sekrit ✓");
  });

  it("returns null for another passcode, tampering and malformed values", async () => {
    const cipher = await encryptSecretValue("sekrit", PASSCODE);
    expect(await decryptSecretValue(cipher, { ...PASSCODE, ADMIN_PASSCODE: "other" })).toBeNull();
    const tampered = cipher.slice(0, -1) + (cipher.endsWith("0") ? "1" : "0");
    for (const bad of [tampered, "", "abc", "zz:zz", cipher.split(":")[0]]) {
      expect(await decryptSecretValue(bad, PASSCODE)).toBeNull();
    }
  });
});

describe("encryption without full configuration", () => {
  it("still reads saved values when only the public URL is missing", async () => {
    const cipher = await encryptSecretValue("sekrit", PASSCODE);
    expect(await decryptSecretValue(cipher, { ADMIN_PASSCODE: "owner-pass" })).toBe("sekrit");
  });

  it("never encrypts under a well-known key", async () => {
    await expect(encryptSecretValue("sekrit", { PUBLIC_APP_URL: "http://localhost:5173" })).rejects.toThrow(
      "ADMIN_PASSCODE",
    );
  });
});

describe("maskSecret and isPlaceholderSecret", () => {
  it("masks all of a short value and the middle of a long one", () => {
    expect(maskSecret("12345678")).toBe("••••••••");
    expect(maskSecret(ZERNIO_KEY)).toBe("zrn_••••3456");
  });

  it("recognizes placeholders", () => {
    const placeholders = [
      undefined, null, "", "  ", "zrn_local_placeholder_1", "zrn_replace_me", "whsec_local_placeholder",
      "whsec_replace_me", "oc_sk_replace_me", "acc_local_placeholder", "acc_replace_me",
      "anything_replace_me", "anything_placeholder",
    ];
    for (const value of placeholders) expect(isPlaceholderSecret(value)).toBe(true);
    expect(isPlaceholderSecret(ZERNIO_KEY)).toBe(false);
  });
});

describe("saved credentials", () => {
  it("override the environment, keep bindings, and can be cleared", async () => {
    await saveWorkspaceSecret(d1, env, "ZERNIO_API_KEY", `  ${ZERNIO_KEY} `);
    const effective = await resolveEffectiveEnv(d1, env);
    expect(effective.ZERNIO_API_KEY).toBe(ZERNIO_KEY);
    expect(effective.ZERNIO_WEBHOOK_SECRET).toBe("whsec_from_env");
    expect(effective.DB).toBe(d1);
    expect(env.ZERNIO_API_KEY).toBe("zrn_replace_me");

    await saveWorkspaceSecret(d1, env, "ZERNIO_API_KEY", "zrn_live_replacement");
    expect((await resolveEffectiveEnv(d1, env)).ZERNIO_API_KEY).toBe("zrn_live_replacement");
    await saveWorkspaceSecret(d1, env, "ZERNIO_API_KEY", " ");
    expect((await resolveEffectiveEnv(d1, env)).ZERNIO_API_KEY).toBe("zrn_replace_me");
  });

  it("report their source without exposing secrets", async () => {
    await saveWorkspaceSecret(d1, env, "ZERNIO_API_KEY", ZERNIO_KEY);
    await saveWorkspaceSecret(d1, env, "ZERNIO_DEFAULT_ACCOUNT_NAME", "Kedai Kopi Utama");
    const status = await getCredentialsStatus(d1, env);
    expect(status.keys.ZERNIO_API_KEY).toMatchObject({
      source: "ui",
      maskedPreview: "zrn_••••3456",
      isPlaceholder: false,
      updatedAt: expect.any(Number),
    });
    expect(status.keys.ZERNIO_WEBHOOK_SECRET).toMatchObject({ source: "env", updatedAt: null });
    expect(status.keys.OPENAI_API_KEY).toMatchObject({ source: "unset", maskedPreview: null });
    expect(status.keys.ZERNIO_DEFAULT_ACCOUNT_NAME.maskedPreview).toBe("Kedai Kopi Utama");
    expect(status).toMatchObject({ defaultAccountName: "Kedai Kopi Utama", mcpConfigured: false });
    expect(JSON.stringify(status)).not.toContain(ZERNIO_KEY);
    expect(JSON.stringify(status)).not.toContain("whsec_from_env");
  });

  it("fall back to the environment after a passcode change or before the migration", async () => {
    await saveWorkspaceSecret(d1, env, "ZERNIO_WEBHOOK_SECRET", "whsec_saved_value");
    const rotated = { ...env, ADMIN_PASSCODE: "new-pass" };
    expect((await resolveEffectiveEnv(d1, rotated)).ZERNIO_WEBHOOK_SECRET).toBe("whsec_from_env");
    expect((await getCredentialsStatus(d1, rotated)).keys.ZERNIO_WEBHOOK_SECRET.source).toBe("env");

    const unmigrated = createTestD1(["0000_init"]);
    expect((await resolveEffectiveEnv(unmigrated, env)).ZERNIO_WEBHOOK_SECRET).toBe("whsec_from_env");
  });
});

describe("MCP token", () => {
  const verify = (authorization?: string) =>
    verifyMcpBearerRequest(
      new Request("https://crm.example.com/mcp", {
        headers: authorization ? { Authorization: authorization } : {},
      }),
      env,
    );

  it("is shown once, defaults to setup access, and is replaced on rotation", async () => {
    const created = await getOrCreateMcpToken(d1, env);
    expect(created).toMatchObject({ scope: "setup" });
    expect(created.token).toMatch(/^mcp_setup_[0-9a-f]{48}$/);
    // Asking for more access without rotating must not widen, or pretend to widen, the token.
    const again = await getOrCreateMcpToken(d1, env, { scope: "full" });
    expect(again).toEqual({
      maskedPreview: created.maskedPreview,
      configured: true,
      scope: "setup",
    });
    expect(await verify(`Bearer ${created.token}`)).toBe("setup");

    const rotated = await getOrCreateMcpToken(d1, env, { rotate: true, scope: "full" });
    expect(await verify(`Bearer ${created.token}`)).toBeNull();
    expect(await verify(`bearer ${rotated.token}`)).toBe("full");
    expect(await getCredentialsStatus(d1, env)).toMatchObject({ mcpScope: "full" });
  });

  it("is the only thing that authenticates", async () => {
    const { token } = await getOrCreateMcpToken(d1, env);
    for (const bad of [undefined, "Bearer ", "Bearer wrong", "Bearer owner-pass", `Basic ${token}`, token]) {
      expect(await verify(bad)).toBeNull();
    }
    env.PUBLIC_APP_URL = "";
    expect(await verify(`Bearer ${token}`)).toBeNull();
  });

  it("is refused on a public deployment that uses a published passcode", async () => {
    env.ADMIN_PASSCODE = "change-me";
    const { token } = await getOrCreateMcpToken(d1, env);
    expect(await verify(`Bearer ${token}`)).toBeNull();
    env.PUBLIC_APP_URL = "http://localhost:5173";
    expect(await verify(`Bearer ${token}`)).toBe("setup");
  });

  it("keeps a token from before scopes, but gives it no access", async () => {
    const legacy = `mcp_sk_${"a".repeat(48)}`;
    await saveWorkspaceSecret(d1, env, "MCP_BEARER_TOKEN", legacy);
    expect(await verify(`Bearer ${legacy}`)).toBeNull();
    expect(await getCredentialsStatus(d1, env)).toMatchObject({ mcpConfigured: true, mcpScope: null });
    expect((await getOrCreateMcpToken(d1, env)).token).toBeUndefined();
  });
});
