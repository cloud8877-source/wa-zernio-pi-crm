import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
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

/** An in-memory SQLite database with the real migrations, behind the part of D1's API drizzle uses. */
function createTestD1(migrations = ["0000_init", "0001_settings_and_mcp"]): D1Database {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of migrations) sqlite.exec(readFileSync(`drizzle/${name}.sql`, "utf8"));
  const statement = (sql: string, params: SQLInputValue[] = []) => {
    const all = async () => ({ results: sqlite.prepare(sql).all(...params), success: true, meta: {} });
    return {
      bind: (...values: SQLInputValue[]) => statement(sql, values),
      all,
      run: all,
      raw: async () => {
        const prepared = sqlite.prepare(sql);
        prepared.setReturnArrays(true);
        return prepared.all(...params);
      },
    };
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: ReturnType<typeof statement>[]) => {
      const results = [];
      for (const item of statements) results.push(await item.all());
      return results;
    },
  } as unknown as D1Database;
}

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

  it("is shown once and replaced on rotation", async () => {
    const created = await getOrCreateMcpToken(d1, env);
    expect(created.token).toMatch(/^mcp_sk_[0-9a-f]{48}$/);
    const again = await getOrCreateMcpToken(d1, env);
    expect(again).toEqual({ maskedPreview: created.maskedPreview, configured: true });

    const rotated = await getOrCreateMcpToken(d1, env, true);
    expect(rotated.token).not.toBe(created.token);
    expect(await verify(`Bearer ${created.token}`)).toBe(false);
    expect(await verify(`Bearer ${rotated.token}`)).toBe(true);
  });

  it("or the admin passcode authenticates, and nothing else does", async () => {
    expect(await verify("Bearer owner-pass")).toBe(true);
    const { token } = await getOrCreateMcpToken(d1, env);
    expect(await verify(`bearer ${token}`)).toBe(true);
    expect(await verify("Bearer owner-pass")).toBe(true);
    for (const bad of [undefined, "Bearer ", "Bearer wrong", `Basic ${token}`, `${token}`]) {
      expect(await verify(bad)).toBe(false);
    }
  });
});
