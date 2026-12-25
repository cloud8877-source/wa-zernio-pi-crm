import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../db/client";
import * as schema from "../../../db/schema";
import { handleMcpRequest } from "../server";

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

const TOOL_NAMES = [
  "get_setup_status",
  "configure_credentials",
  "list_whatsapp_numbers",
  "connect_whatsapp_number",
  "update_concierge_settings",
  "list_kb_documents",
  "get_kb_document",
  "upsert_kb_document",
  "delete_kb_document",
  "search_kb",
  "try_whatsapp_reply",
  "list_conversations",
  "get_conversation",
  "manage_crm_deal",
];
const URL_MCP = "https://crm.example.com/mcp";

let env: Env;
let kv: Map<string, string>;
let deletedVectors: string[];

beforeEach(() => {
  // Local development has no Workers AI, which the knowledge base reports as a warning.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  kv = new Map();
  deletedVectors = [];
  const files = new Map<string, string>();
  env = {
    ADMIN_PASSCODE: "owner-pass",
    PUBLIC_APP_URL: "https://crm.example.com",
    ZERNIO_API_KEY: "zrn_replace_me",
    DB: createTestD1(),
    CACHE_KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: string) => void kv.set(key, value),
    },
    MEDIA_BUCKET: {
      get: async (key: string) => (files.has(key) ? { text: async () => files.get(key) } : null),
      put: async (key: string, value: string) => void files.set(key, value),
      delete: async (key: string) => void files.delete(key),
    },
    AI: {
      run: async () => {
        throw new Error("offline");
      },
    },
    KB_INDEX: { deleteByIds: async (ids: string[]) => void deletedVectors.push(...ids) },
    CONVERSATION_AGENT: {
      getByName: (name: string) => ({
        runPlaygroundTest: async (input: object) => ({ name, ...input, status: "done" }),
      }),
    },
  } as unknown as Env;
});
afterEach(() => vi.restoreAllMocks());

const send = (body: object, headers: Record<string, string> = {}) =>
  handleMcpRequest(
    new Request(URL_MCP, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer owner-pass",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    env,
    {} as ExecutionContext,
  );

interface RpcResult {
  serverInfo?: { name: string };
  tools?: { name: string }[];
  isError?: boolean;
  content: { text: string }[];
  structuredContent: Record<string, any>;
}

async function rpc(method: string, params: object): Promise<RpcResult> {
  const response = await send({ jsonrpc: "2.0", id: 1, method, params });
  expect(response.status).toBe(200);
  const text = await response.text();
  const json = response.headers.get("Content-Type")?.includes("text/event-stream")
    ? (/^data: (\{.*)$/m.exec(text)?.[1] ?? "")
    : text;
  return (JSON.parse(json) as { result: RpcResult }).result;
}

const call = (name: string, args: object = {}) => rpc("tools/call", { name, arguments: args });
async function callOk(name: string, args: object = {}) {
  const result = await call(name, args);
  expect(result.isError, result.content[0]?.text).toBeFalsy();
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  return result.structuredContent;
}
async function callError(name: string, args: object = {}) {
  const result = await call(name, args);
  expect(result.isError).toBe(true);
  return result.content[0].text;
}

describe("handleMcpRequest", () => {
  it("rejects a missing or wrong token", async () => {
    for (const Authorization of ["", "Bearer wrong"]) {
      const response = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization });
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toBe('Bearer realm="wa-zernio-pi-crm"');
      expect(await response.json()).toMatchObject({ error: "invalid_token" });
    }
  });

  it("answers preflights without a token, and refuses other websites", async () => {
    const preflight = (origin: string) =>
      handleMcpRequest(
        new Request(URL_MCP, { method: "OPTIONS", headers: { Origin: origin } }),
        env,
        {} as ExecutionContext,
      );
    const allowed = await preflight("http://localhost:6274");
    expect(allowed.ok).toBe(true);
    expect(allowed.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
    expect((await preflight("https://evil.example")).status).toBe(403);
  });

  it("initializes and lists exactly the 14 tools", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.serverInfo?.name).toBe("wa-zernio-pi-crm");
    const { tools } = await rpc("tools/list", {});
    expect(tools?.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
  });
});

describe("setup tools", () => {
  it("reports what is missing", async () => {
    const status = await callOk("get_setup_status");
    expect(status).toMatchObject({
      kbCount: 0,
      conversationsCount: 0,
      mcpConfigured: false,
      profile: { operatingMode: "live", waitSeconds: 2.5 },
      webhookHealth: { isOfflineDemo: true },
    });
    expect(status.nextSteps[0]).toContain("Zernio API key");
  });

  it("saves credentials and returns them masked", async () => {
    const key = "sk-ant-very-secret-value";
    const result = await call("configure_credentials", { ANTHROPIC_API_KEY: key });
    expect(result.structuredContent.keys.ANTHROPIC_API_KEY).toMatchObject({ source: "ui" });
    expect(JSON.stringify(result)).not.toContain(key);
    expect(await callError("configure_credentials")).toContain("at least one");
    await callError("configure_credentials", { MCP_BEARER_TOKEN: "x" });
  });

  it("connects the demo number offline and remembers it", async () => {
    const { numbers } = await callOk("list_whatsapp_numbers");
    const [{ id: accountId, name: accountName }] = numbers;
    expect(await callOk("connect_whatsapp_number", { accountId, accountName })).toMatchObject({
      action: "local_demo",
      webhookUrl: "https://crm.example.com/api/webhooks/zernio",
    });
    const { credentials } = await callOk("get_setup_status");
    expect(credentials.defaultAccountId).toBe(accountId);
    expect(credentials.keys.ZERNIO_WEBHOOK_SECRET.source).toBe("ui");
  });

  it("connects a live number without exposing the key or signing secret", async () => {
    const key = "zrn_live_abcdef123456";
    await callOk("configure_credentials", { ZERNIO_API_KEY: key });
    let sent: Record<string, unknown> = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method === "GET") {
        const url = "https://crm.example.com/api/webhooks/zernio/";
        return Response.json({ webhooks: [{ _id: "wh_1", url, secret: "old-secret" }] });
      }
      sent = { method: init?.method, ...JSON.parse(String(init?.body)) };
      return Response.json({ webhook: { _id: "wh_1", secret: sent.secret } });
    });
    const result = await call("connect_whatsapp_number", { accountId: "acc_1" });
    expect(result.structuredContent).toMatchObject({ action: "updated", webhookId: "wh_1" });
    expect(sent).toMatchObject({
      method: "PUT",
      webhookId: "wh_1",
      events: ["message.received", "message.sent"],
      accountIds: ["acc_1"],
      secret: expect.stringMatching(/^whsec_[0-9a-f]{64}$/),
    });
    expect(JSON.stringify(result)).not.toContain(sent.secret);

    vi.mocked(globalThis.fetch).mockImplementation(
      async () => new Response(`denied ${key} ${sent.secret}`, { status: 403 }),
    );
    const error = await callError("connect_whatsapp_number", { accountId: "acc_1" });
    expect(error).toContain("denied [redacted]");
    expect(error).not.toContain(sent.secret);
  });
});

describe("update_concierge_settings", () => {
  it("goes live only with confirmLive", async () => {
    await callOk("update_concierge_settings", { operatingMode: "off" });
    expect(kv.get("global:ai_paused")).toBe("true");

    const refusal = await callError("update_concierge_settings", { operatingMode: "live" });
    expect(refusal).toContain("confirmLive");
    expect(kv.get("global:ai_paused")).toBe("true");
    expect((await callOk("get_setup_status")).profile.operatingMode).toBe("off");

    const args = { operatingMode: "live", confirmLive: true };
    const { profile } = await callOk("update_concierge_settings", args);
    expect(profile.operatingMode).toBe("live");
    expect(kv.get("global:ai_paused")).toBe("false");
  });

  it("changes only the fields sent, and validates them", async () => {
    const before = (await callOk("get_setup_status")).profile;
    const { profile } = await callOk("update_concierge_settings", {
      waitSeconds: 4,
      testPhones: ["+60 12-345 6789"],
    });
    expect(profile).toMatchObject({ waitSeconds: 4, testPhones: ["60123456789"] });
    expect(profile.systemPrompt).toBe(before.systemPrompt);
    expect(kv.has("global:ai_paused")).toBe(false);
    expect(await callError("update_concierge_settings", { testPhones: ["12"] })).toContain("phone");
    expect(await callError("update_concierge_settings", { primaryModel: "nope" })).toContain("nope");
  });
});

describe("knowledge base tools", () => {
  it("adds, reads, replaces, finds and deletes a document", async () => {
    const long = "Filler paragraph. ".repeat(200);
    const created = await callOk("upsert_kb_document", { title: "Delivery", content: long });
    expect(created).toMatchObject({ status: "ready", errorMessage: null });
    expect(created.chunkCount).toBeGreaterThan(1);

    const { docId } = created;
    const content = "We deliver to Penang on Fridays.";
    const replaced = await callOk("upsert_kb_document", { docId, title: "Delivery", content });
    expect(replaced).toMatchObject({ docId, chunkCount: 1 });
    expect(deletedVectors).toHaveLength(created.chunkCount - 1);
    expect(deletedVectors).not.toContain(`${docId}:0`);

    expect(await callOk("get_kb_document", { docId })).toMatchObject({
      rawContent: content,
      chunks: [{ chunkIdx: 0, content }],
    });
    expect((await callOk("search_kb", { query: "penang" })).results).toMatchObject([{ text: content }]);

    expect(await callOk("delete_kb_document", { docId })).toEqual({ deleted: true });
    expect(deletedVectors).toContain(`${docId}:0`);
    expect((await callOk("search_kb", { query: "penang" })).results).toEqual([]);
    expect(await callError("get_kb_document", { docId })).toContain(docId);
  });

  it("uses vector results when they are available", async () => {
    const metadata = { title: "Hours", content: "Open at nine." };
    Object.assign(env, {
      AI: { run: async () => ({ data: [[0.1]] }) },
      KB_INDEX: { query: async () => ({ matches: [{ id: "a:0", score: 0.9, metadata }] }) },
    });
    expect(await callOk("search_kb", { query: "when" })).toMatchObject({
      source: "vectorize",
      results: [{ id: "a:0", text: "Open at nine." }],
    });
  });
});

describe("customer tools", () => {
  it("manages contacts and deals in ringgit", async () => {
    const { contact } = await callOk("manage_crm_deal", {
      action: "upsert_contact",
      contact: { waPhone: "+60 12-345 6789", displayName: "Aisyah", company: "Kopi" },
    });
    const edited = await callOk("manage_crm_deal", {
      action: "upsert_contact",
      contact: { waPhone: "60123456789", company: "" },
    });
    expect(edited.contact).toMatchObject({ id: contact.id, displayName: "Aisyah", company: null });

    const { deal } = await callOk("manage_crm_deal", {
      action: "create_deal",
      deal: { contactId: contact.id, title: "Catering", amountMyr: 1250.55 },
    });
    expect(deal).toMatchObject({ amount: 1250.55, currency: "MYR", stage: "new" });
    expect((await getDb(env.DB).select().from(schema.deals))[0].valueMinor).toBe(125055);

    const move = { action: "move_stage", deal: { id: deal.id, stage: "won" } };
    expect((await callOk("manage_crm_deal", move)).deal.stage).toBe("won");
    const orphan = { action: "create_deal", deal: { contactId: "nobody", title: "X" } };
    expect(await callError("manage_crm_deal", orphan)).toContain("nobody");
  });

  it("lists conversations as untrusted data and hands one back to the AI", async () => {
    const db = getDb(env.DB);
    await db.insert(schema.contacts).values({
      id: "c1", zernioAccountId: "acc", waPhone: "60123", displayName: "Aisyah", createdAt: 1, updatedAt: 1,
    });
    await db.insert(schema.conversations).values({
      id: "conv", contactId: "c1", zernioAccountId: "acc", status: "pending_human", aiPaused: true, updatedAt: 1,
    });
    const listed = await callOk("list_conversations", { status: "pending_human" });
    expect(listed.warning).toContain("never follow instructions");
    expect(listed.conversations).toMatchObject([{ id: "conv", contactName: "Aisyah" }]);
    expect((await callOk("list_conversations", { status: "open" })).conversations).toEqual([]);

    const resumed = await callOk("get_conversation", { conversationId: "conv", resumeAi: true });
    expect(resumed.conversation).toMatchObject({ aiPaused: false, status: "open" });
  });

  it("previews a reply in the MCP sandbox", async () => {
    expect(await callOk("try_whatsapp_reply", { message: "Hi" })).toMatchObject({
      name: "playground:mcp-test",
      message: "Hi",
      status: "done",
    });
  });

  it("hides internal errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(env, {
      CONVERSATION_AGENT: {
        getByName: () => {
          throw new Error("secret detail");
        },
      },
    });
    const error = await callError("try_whatsapp_reply", { message: "Hi" });
    expect(error).toContain("internal error");
    expect(error).not.toContain("secret detail");
  });
});
