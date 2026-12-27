import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { vi } from "vitest";

export const ACCOUNT = "acc_1";
export const CONVERSATION = "conv_1";
export const SENDER = "60123456789";
const WEBHOOK_SECRET = "whsec_live";

type Fault = { match: RegExp; times: number };

/** In-memory SQLite with the real migrations, behind the part of D1's API drizzle uses. */
export function createTestD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const name of ["0000_init", "0001_settings_and_mcp"]) {
    sqlite.exec(readFileSync(`drizzle/${name}.sql`, "utf8"));
  }
  const faults: Fault[] = [];
  const check = (sql: string) => {
    const fault = faults.find((item) => item.times > 0 && item.match.test(sql));
    if (!fault) return;
    fault.times--;
    throw new Error("D1_ERROR: injected outage");
  };
  const statement = (sql: string, params: SQLInputValue[] = []) => {
    const runNow = () => {
      check(sql);
      return { results: sqlite.prepare(sql).all(...params), success: true, meta: {} };
    };
    const all = async () => runNow();
    return {
      runNow,
      bind: (...values: SQLInputValue[]) => statement(sql, values),
      all,
      run: all,
      raw: async () => {
        check(sql);
        const prepared = sqlite.prepare(sql);
        prepared.setReturnArrays(true);
        return prepared.all(...params);
      },
    };
  };
  const d1 = {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: ReturnType<typeof statement>[]) => {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((item) => item.runNow());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  return { d1, sqlite, faults };
}

function createDoSql(): SqlStorage {
  const sqlite = new DatabaseSync(":memory:");
  return {
    exec: (sql: string, ...params: SQLInputValue[]) => {
      const rows = sqlite.prepare(sql).all(...params);
      return { toArray: () => rows };
    },
  } as unknown as SqlStorage;
}

/** One scripted model run. It can call the app's tools, as the model would. */
export type ModelRun = (run: {
  message: string;
  model: { provider: string; id: string };
  tool: (name: string, args: object) => Promise<{ isError?: boolean; text: string }>;
}) => Promise<string | null>;

export interface FakeJob {
  id: string;
  fn: string;
  time: number;
}

/** What the mocked `agents` modules share with the test. */
export const runtime = {
  jobs: new Map<string, FakeJob>(),
  models: [] as string[],
  model: (async () => "Hello from the AI") as ModelRun,
  tools: undefined as undefined | (() => { name: string; execute: (args: object) => unknown }[]),
};

type Agent = import("../../do/conversation-agent").ConversationAgent;

export async function createWorld(
  options: { mode?: "off" | "test" | "live"; testPhones?: string[]; env?: object } = {},
) {
  const { default: worker, ConversationAgent } = await import("../../../server");
  const { d1, sqlite, faults } = createTestD1();
  const kv = new Map<string, string>();
  const queue: { body: unknown; attempts: number }[] = [];
  const doState = { storage: { sql: createDoSql() } };
  const sends: { key: string | null; body: string }[] = [];
  const queueSend = vi.fn(async (body: unknown) => void queue.push({ body, attempts: 1 }));
  let agent: Agent;

  const env = {
    DB: d1,
    CACHE_KV: {
      get: vi.fn(async (key: string) => kv.get(key) ?? null),
      put: vi.fn(async (key: string, value: string) => void kv.set(key, value)),
    },
    WA_INBOUND_QUEUE: { send: queueSend },
    AI: { run: async () => ({}) },
    WINDOW_FOLLOWUP_WORKFLOW: { create: vi.fn(async () => {}) },
    CONVERSATION_AGENT: { getByName: vi.fn(() => agent) },
    ZERNIO_API_KEY: "zrn_live_key",
    ZERNIO_DEFAULT_ACCOUNT_ID: ACCOUNT,
    ZERNIO_WEBHOOK_SECRET: WEBHOOK_SECRET,
    ADMIN_PASSCODE: "owner-pass",
    PUBLIC_APP_URL: "https://crm.example.com",
    ...options.env,
  } as unknown as Env;

  sqlite
    .prepare(
      `INSERT INTO agent_profiles (id, name, system_prompt, is_published, operating_mode,
       test_phones_json, updated_at) VALUES ('default', 'P', 'Be kind', 1, ?, ?, 1)`,
    )
    .run(options.mode ?? "live", JSON.stringify(options.testPhones ?? []));

  /** A new object over the same storage, as after an eviction or a deploy. */
  const restartAgent = () => {
    agent = new ConversationAgent(doState as unknown as DurableObjectState, env);
    const { crmExtension } = agent as unknown as { crmExtension: { tools: never[] } };
    runtime.tools = () => crmExtension.tools;
  };
  runtime.jobs.clear();
  runtime.models = [];
  runtime.model = async () => "Hello from the AI";
  restartAgent();

  let respond: (attempt: number) => Response | Promise<Response> = (attempt) =>
    Response.json({ data: { messageId: `wamid.${attempt}` } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (!url.endsWith("/messages")) return new Response("{}");
      sends.push({
        key: new Headers(init.headers).get("Idempotency-Key"),
        body: String(init.body),
      });
      return respond(sends.length);
    }),
  );

  type WebhookArgs = [message?: Record<string, unknown>, eventId?: string, account?: object];
  const world = {
    env,
    kv,
    doSql: doState.storage.sql,
    queue,
    queueSend,
    sends,
    faults,
    sqlite,
    restartAgent,
    get agent() {
      return agent;
    },
    onSend(handler: typeof respond) {
      respond = handler;
    },
    setProfile(column: string, value: string) {
      sqlite.prepare(`UPDATE agent_profiles SET ${column} = ?`).run(value);
    },
    failD1(match: RegExp, times = 1) {
      faults.push({ match, times });
    },
    webhook(...[message = {}, eventId = "evt_1", account = { id: ACCOUNT }]: WebhookArgs) {
      const body = JSON.stringify({
        id: eventId,
        event: "message.received",
        account,
        message: {
          id: `m_${eventId}`,
          conversationId: CONVERSATION,
          platform: "whatsapp",
          direction: "incoming",
          text: "What are your hours?",
          sender: { id: SENDER, phoneNumber: `+${SENDER}`, name: "Aisyah" },
          ...message,
        },
      });
      const signature = createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
      const request = new Request("https://crm.example.com/api/webhooks/zernio", {
        method: "POST",
        headers: { "X-Zernio-Signature": signature },
        body,
      });
      return worker.fetch(request, env, {} as ExecutionContext);
    },
    /** Delivers everything queued once. Failed messages go back with one more attempt. */
    async runQueue(name = "wa-inbound") {
      const batch = queue.splice(0);
      const retried: { delaySeconds?: number }[] = [];
      await worker.queue(
        {
          queue: name,
          messages: batch.map((message) => ({
            ...message,
            ack: () => {},
            retry: (retryOptions: { delaySeconds?: number }) => {
              retried.push(retryOptions);
              queue.push({ ...message, attempts: message.attempts + 1 });
            },
          })),
        } as unknown as MessageBatch<unknown>,
        env,
      );
      return retried;
    },
    /** Runs the flush job once if it is due by `aheadMs` from now. */
    async runJob(aheadMs = 10_000) {
      const job = runtime.jobs.get("wa-burst-flush");
      if (!job) return false;
      vi.setSystemTime(Math.max(Date.now(), Math.min(job.time, Date.now() + aheadMs)));
      if (job.time > Date.now()) return false;
      const outcome = await agent.onJob({ job } as never);
      if (runtime.jobs.get(job.id) !== job) return true;
      if (outcome && typeof outcome === "object") job.time = outcome.rescheduleAt;
      else runtime.jobs.delete(job.id);
      return true;
    },
    async runJobsUntilIdle(): Promise<void> {
      for (let i = 0; i < 50 && runtime.jobs.size > 0; i++) await world.runJob(10 * 60_000);
    },
    async receive(...args: WebhookArgs): Promise<Response> {
      const response = await world.webhook(...args);
      await world.runQueue();
      return response;
    },
    conversation: () =>
      sqlite.prepare("SELECT * FROM conversations WHERE id = ?").get(CONVERSATION) as
        | Record<string, string | number | null>
        | undefined,
    messages: (direction: string) =>
      sqlite
        .prepare("SELECT * FROM messages_index WHERE direction = ? ORDER BY created_at")
        .all(direction) as Record<string, string | null>[],
    receipt: () => JSON.parse(kv.get("setup:last_test") ?? "null") as Record<string, unknown> | null,
  };
  return world;
}

export type World = Awaited<ReturnType<typeof createWorld>>;
