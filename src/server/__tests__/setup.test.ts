import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../db/client";
import * as schema from "../../db/schema";
import { createAdminSessionCookie } from "../auth";
import { getCredentialsStatus, resolveEffectiveEnv, saveWorkspaceSecret } from "../settings-crypto";
import { createTestD1 } from "./test-d1";

/** Calls the real server functions. Only the framework's transport around them is replaced. */
const mocks = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  request: null as unknown as Request,
}));
vi.mock("cloudflare:workers", () => ({ env: mocks.env }));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => mocks.request,
  setResponseHeader: () => {},
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (run: (context: object) => unknown) => (options: object = {}) => run(options),
    };
    return builder;
  },
}));

const app = await import("../functions/app");

const APP_URL = "https://crm.example.com";
const WEBHOOK_URL = `${APP_URL}/api/webhooks/zernio`;
const PHONE = "+60123456789";
const MODELS = {
  primaryProvider: "opencode-go",
  primaryModel: "kimi-k3",
  fallbackProvider: "cloudflare",
  fallbackModel: "@cf/zai-org/glm-4.7-flash",
};
const env = mocks.env as unknown as Env;
let kv: Map<string, string>;
/** What Zernio has registered. Tests change it to simulate a webhook that went bad. */
let webhook: Record<string, unknown> | null;
let zernioRefuses: boolean;

beforeEach(async () => {
  kv = new Map();
  webhook = null;
  zernioRefuses = false;
  for (const key of Object.keys(mocks.env)) delete mocks.env[key];
  Object.assign(mocks.env, {
    ADMIN_PASSCODE: "owner-pass",
    PUBLIC_APP_URL: APP_URL,
    ZERNIO_API_KEY: "zrn_replace_me",
    DB: createTestD1(),
    CACHE_KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => void kv.set(key, value),
    },
    AI: {},
  });
  const cookie = (await createAdminSessionCookie(env)).split(";")[0];
  mocks.request = new Request(`${APP_URL}/settings`, { headers: { Cookie: cookie } });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    if (init?.method === "GET") return Response.json({ webhooks: webhook ? [webhook] : [] });
    if (zernioRefuses) return new Response("denied", { status: 403 });
    webhook = { _id: "wh_1", failureCount: 0, ...JSON.parse(String(init?.body)) };
    return Response.json({ webhook });
  });
});
afterEach(() => vi.restoreAllMocks());

const overview = () => app.getDashboardOverviewFn();
const setup = async () => (await overview()).setup;
const save = (changes: object) =>
  app.saveAgentProfileFn({
    data: { systemPrompt: "Help.", debounceMs: 2500, globalPaused: false, ...changes },
  });
const goLive = () => save({ operatingMode: "live", confirmLive: true });
const forceMode = async (operatingMode: "off" | "test" | "live") => {
  await overview();
  await getDb(env.DB).update(schema.agentProfiles).set({ operatingMode });
};
const connect = (accountId = "acc_1") => app.connectZernioNumberFn({ data: { accountId } });
const recordTest = (changes: object = {}) => {
  const now = Date.now();
  const proof = {
    accountId: "acc_1", phone: "60123456789", provider: "opencode-go", model: "kimi-k3",
    receivedAt: now, repliedAt: now, ...changes,
  };
  kv.set("setup:last_test", JSON.stringify(proof));
};
async function makeReady() {
  await app.saveCredentialsFn({
    data: { ZERNIO_API_KEY: "zrn_live_abcdef", OPENCODE_API_KEY: "oc_live_abcdef" },
  });
  expect((await connect()).ok).toBe(true);
  await save({ operatingMode: "test", testPhones: [PHONE] });
  recordTest();
}

describe("operating mode", () => {
  it("starts Off in a new workspace, with nothing claimed as ready", async () => {
    const { profile, setup } = await overview();
    expect(profile.operatingMode).toBe("off");
    expect(setup).toMatchObject({ stepsCompleted: 0, canGoLive: false, webhookVerifiedAt: null });
    expect(setup.blockers).toHaveLength(3);
  });

  it("uses Off for any profile inserted without a mode", async () => {
    const db = getDb(env.DB);
    await db.insert(schema.agentProfiles).values({ id: "x", name: "x", systemPrompt: "x", updatedAt: 1 });
    expect((await db.select().from(schema.agentProfiles))[0].operatingMode).toBe("off");
  });

  it("goes Live after a verified webhook, a real test reply and confirmation", async () => {
    await makeReady();
    expect(await setup()).toMatchObject({
      canGoLive: true, blockers: [], webhookReady: true, aiReady: true, stepsCompleted: 4,
      lastTestAt: expect.any(Number),
    });
    await expect(save({ operatingMode: "live" })).rejects.toThrow("Confirm");
    expect((await overview()).profile.operatingMode).toBe("test");
    await goLive();
    expect(await overview()).toMatchObject({ profile: { operatingMode: "live" }, globalPaused: false });
    // Already Live, so ordinary edits need no new confirmation.
    await save({ operatingMode: "live", systemPrompt: "Help more." });
  });

  it("asks again after a pause, including for a workspace saved as Live", async () => {
    await makeReady();
    await goLive();
    await app.pauseAiFn();
    expect(await overview()).toMatchObject({ profile: { operatingMode: "off" }, globalPaused: true });
    await expect(save({ operatingMode: "live" })).rejects.toThrow("Confirm");

    await forceMode("live");
    await expect(save({ operatingMode: "live" })).rejects.toThrow("Confirm");
    await expect(save({})).rejects.toThrow("Confirm");
    expect(kv.get("global:ai_paused")).toBe("true");
  });

  it("rejects a stale unconfirmed Live save after, or during, a pause", async () => {
    await makeReady();
    await goLive();
    // A page opened while Live still sends Live, without a new confirmation.
    const staleSave = () => save({ operatingMode: "live", systemPrompt: "Stale." });
    const expectOff = async () =>
      expect(await overview()).toMatchObject({
        profile: { operatingMode: "off", systemPrompt: "Help." }, globalPaused: true,
      });
    await app.pauseAiFn();
    await expect(staleSave()).rejects.toThrow("Confirm");
    await expectOff();

    await save({ operatingMode: "test" });
    recordTest();
    await goLive();
    // This time the pause lands after the save has already read the workspace as Live.
    vi.spyOn(env.CACHE_KV, "get").mockImplementationOnce((async () => {
      await app.pauseAiFn();
      return "false";
    }) as never);
    await expect(staleSave()).rejects.toThrow("changed while saving");
    await expectOff();
  });

  it("lets a pause win over a Live save that is still being checked", async () => {
    await makeReady();
    const reply = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      await app.pauseAiFn();
      return reply(...args);
    });
    await expect(goLive()).rejects.toThrow("changed while saving");
    expect(await overview()).toMatchObject({ profile: { operatingMode: "off" }, globalPaused: true });
  });

  it("keeps an existing Live workspace Live through unrelated saves", async () => {
    await forceMode("live");
    await app.saveModelRoutingFn({ data: { ...MODELS, primaryModel: "glm-5.3" } });
    await app.saveCredentialsFn({ data: { OPENAI_API_KEY: "sk-live-abcdef" } });
    expect((await overview()).profile).toMatchObject({
      operatingMode: "live", primaryModel: "glm-5.3",
    });
  });
});

describe("saving models", () => {
  it("changes nothing but the models", async () => {
    await save({ operatingMode: "off", globalPaused: true, systemPrompt: "Mine." });
    const before = (await overview()).profile;
    await app.saveModelRoutingFn({
      data: { ...MODELS, primaryProvider: "anthropic", primaryModel: "claude-sonnet-5-6" },
    });
    const { profile, globalPaused } = await overview();
    expect(profile).toEqual({
      ...before, primaryProvider: "anthropic", primaryModel: "claude-sonnet-5-6",
      updatedAt: profile.updatedAt,
    });
    expect(globalPaused).toBe(true);
  });

  it("rejects unknown models, and the profile form cannot change them", async () => {
    for (const bad of [{ primaryModel: "nope" }, { primaryProvider: "" }, { fallbackModel: " " }]) {
      await expect(app.saveModelRoutingFn({ data: { ...MODELS, ...bad } })).rejects.toThrow("no model");
    }
    await save({ primaryProvider: "openai", primaryModel: "gpt-4o-mini" });
    expect((await overview()).profile).toMatchObject({ primaryModel: "kimi-k3" });
  });
});

describe("test phones", () => {
  it("must be full international numbers", async () => {
    await expect(save({ operatingMode: "test" })).rejects.toThrow("at least one");
    await expect(save({ operatingMode: "test", testPhones: [] })).rejects.toThrow("at least one");
    for (const phone of ["0123456789", "60123456789", "+60123", "+6012345678901234", "+60 12x456789"]) {
      const attempt = save({ operatingMode: "test", testPhones: [PHONE, phone] });
      await expect(attempt).rejects.toThrow("country code");
    }
    await save({ operatingMode: "test", testPhones: ["+60 12-345 6789", " (+60) 123456789", ""] });
    expect((await overview()).profile).toMatchObject({
      operatingMode: "test", testPhonesJson: JSON.stringify([PHONE]),
    });
  });

  it("from an old list never stop the owner turning the AI off", async () => {
    await forceMode("live");
    await getDb(env.DB).update(schema.agentProfiles).set({ testPhonesJson: '["0123456789"]' });
    await save({ operatingMode: "off", testPhones: ["0123456789"] });
    expect(await overview()).toMatchObject({ profile: { operatingMode: "off" }, globalPaused: true });
  });
});

describe("readiness proof", () => {
  beforeEach(makeReady);

  it.each([
    ["another account", { accountId: "acc_2" }],
    ["a phone that is not on the list", { phone: "6012345678" }],
    ["another provider", { provider: "openai" }],
    ["the fallback model", { model: "glm-5.3" }],
    ["a message from before the current settings", { receivedAt: 1 }],
    ["no reply time", { repliedAt: null }],
  ])("ignores a test reply with %s", async (_label, change) => {
    recordTest(change);
    expect(await setup()).toMatchObject({ aiReady: false, lastTestAt: null, canGoLive: false });
    await expect(goLive()).rejects.toThrow("Test list");
  });

  it.each([
    ["the Zernio key", { ZERNIO_API_KEY: "zrn_live_other" }],
    ["the signing secret", { ZERNIO_WEBHOOK_SECRET: "whsec_other" }],
    ["the public URL", { PUBLIC_WEBHOOK_BASE_URL: "https://other.example.com" }],
    ["the number", { ZERNIO_DEFAULT_ACCOUNT_ID: "acc_2" }],
  ])("is dropped when %s changes", async (_label, data) => {
    vi.useFakeTimers({ now: Date.now() + 1000, toFake: ["Date"] });
    try {
      await app.saveCredentialsFn({ data });
      expect(await setup()).toMatchObject({ webhookReady: false, aiReady: false });
      await expect(goLive()).rejects.toThrow("Not ready");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops only the AI proof when the model's key changes", async () => {
    vi.useFakeTimers({ now: Date.now() + 1000, toFake: ["Date"] });
    try {
      await app.saveCredentialsFn({ data: { OPENCODE_API_KEY: "oc_live_other" } });
      expect(await setup()).toMatchObject({ webhookReady: true, aiReady: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["is gone", null],
    ["is inactive", { isActive: false }],
    ["serves another number", { accountIds: ["acc_9"] }],
    ["is failing", { failureCount: 3 }],
    ["uses another secret", { secret: "whsec_other" }],
    ["does not receive messages", { events: ["message.sent"] }],
  ])("checks the webhook again before Live, and refuses if it %s", async (_label, change) => {
    webhook = change && { ...webhook, ...change };
    await expect(goLive()).rejects.toThrow("Not ready");
    expect((await overview()).profile.operatingMode).toBe("test");
    expect((await setup()).webhookReady).toBe(false);
  });

  it("refuses Live when Zernio cannot be reached, without forgetting the last check", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    await expect(goLive()).rejects.toThrow("Zernio could not confirm");
    expect((await setup()).webhookReady).toBe(true);
  });

  it("reports the last message received on the connected number only", async () => {
    const contact = (id: string, zernioAccountId: string, lastInboundAt: number) => ({
      id, zernioAccountId, waPhone: id, lastInboundAt, createdAt: 1, updatedAt: 1,
    });
    await getDb(env.DB).insert(schema.contacts).values([
      contact("a", "acc_1", 500), contact("b", "acc_1", 700), contact("c", "acc_2", 900),
    ]);
    expect((await setup()).lastInboundAt).toBe(700);
  });
});

describe("connecting a number", () => {
  it("keeps the working connection when Zernio refuses the new one", async () => {
    await makeReady();
    const before = await resolveEffectiveEnv(env.DB, env);
    zernioRefuses = true;
    const result = await app.connectZernioNumberFn({
      data: { accountId: "acc_2", publicBaseUrl: "https://new.example.com", webhookSecret: "whsec_new" },
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("403") });
    expect(await resolveEffectiveEnv(env.DB, env)).toEqual(before);
    expect((await setup()).webhookReady).toBe(true);
  });

  it("never verifies the offline demo", async () => {
    await app.connectZernioNumberFn({ data: { accountId: "acc_local_placeholder" } });
    expect(await app.checkZernioWebhookHealthFn({ data: {} })).toMatchObject({
      isOfflineDemo: true, verified: false, webhookUrl: WEBHOOK_URL,
    });
    expect((await setup()).webhookReady).toBe(false);
  });

  it("does not put a new number Live without a decision", async () => {
    await app.saveCredentialsFn({ data: { ZERNIO_API_KEY: "zrn_live_abcdef" } });
    await forceMode("live");
    await expect(connect()).rejects.toThrow("Auto-reply is Live");
    expect(webhook).toBeNull();

    await app.pauseAiFn();
    expect((await connect()).ok).toBe(true);
    await forceMode("live");
    kv.set("global:ai_paused", "false");
    expect((await connect()).ok).toBe(true);
    await expect(
      app.saveCredentialsFn({ data: { ZERNIO_DEFAULT_ACCOUNT_ID: "acc_2" } }),
    ).rejects.toThrow("Auto-reply is Live");
  });
});

describe("assistant token", () => {
  it("defaults to setup access, and is revoked for good", async () => {
    const created = await app.generateMcpTokenFn({ data: {} });
    expect(created).toMatchObject({ scope: "setup", configured: true, mcpUrl: `${APP_URL}/mcp` });
    expect(await getCredentialsStatus(env.DB, env)).toMatchObject({ mcpScope: "setup" });
    await expect(
      app.generateMcpTokenFn({ data: { rotate: true, scope: "admin" as never } }),
    ).rejects.toThrow("setup or full");
    await app.revokeMcpTokenFn();
    expect(await getCredentialsStatus(env.DB, env)).toMatchObject({
      mcpConfigured: false, mcpScope: null,
    });
  });

  it("cannot be set or cleared through the credentials form", async () => {
    await saveWorkspaceSecret(env.DB, env, "MCP_BEARER_TOKEN", "kept");
    for (const value of ["chosen", null]) {
      const attempt = app.saveCredentialsFn({
        data: { OPENAI_API_KEY: "sk-live-abcdef", MCP_BEARER_TOKEN: value },
      });
      await expect(attempt).rejects.toThrow("cannot be typed in");
    }
    const { keys, mcpConfigured } = await getCredentialsStatus(env.DB, env);
    expect(mcpConfigured).toBe(true);
    expect(keys.OPENAI_API_KEY.source).toBe("unset");
  });
});

describe("access", () => {
  it("is refused to every new action without a session", async () => {
    mocks.request = new Request(`${APP_URL}/settings`);
    for (const attempt of [
      app.pauseAiFn(),
      app.revokeMcpTokenFn(),
      app.saveModelRoutingFn({ data: MODELS }),
      goLive(),
    ]) {
      await expect(attempt).rejects.toThrow("Unauthorized");
    }
  });

  it("explains a missing public URL at sign-in", async () => {
    mocks.env.PUBLIC_APP_URL = "";
    const result = await app.loginWithPasscodeFn({ data: { passcode: "owner-pass" } });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("PUBLIC_APP_URL") });
  });
});
