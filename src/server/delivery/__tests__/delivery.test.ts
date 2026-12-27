import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT, CONVERSATION, createWorld, runtime, SENDER, type World } from "./world";

vi.mock("@tanstack/react-start/server-entry", () => ({ default: { fetch: vi.fn() } }));
vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
  WorkflowEntrypoint: class {},
}));
vi.mock("../../kb/ingest", () => ({ processKbIngestJob: vi.fn() }));
vi.mock("agents/lifecycle", () => ({
  Lifecycle: {
    install: (host: { onStart(): Promise<void> }) => {
      let started: Promise<void> | undefined;
      const lifecycle = {
        use: () => lifecycle,
        start: () => (started ??= host.onStart()),
        jobs: {
          get: (id: string) => runtime.jobs.get(id),
          push: async (job: { id: string; fn: string; time: number }) => {
            runtime.jobs.set(job.id, { ...job });
          },
        },
      };
      return lifecycle;
    },
  },
}));
vi.mock("agents/harness/pi", () => ({
  PiHarness: class {
    private model = { provider: "", id: "" };
    async root() {
      const setModel = async (model: { provider: string; id: string }) => void (this.model = model);
      return { session: { setModel } };
    }
    async abort() {}
    async prompt(message: string) {
      runtime.models.push(`${this.model.provider}/${this.model.id}`);
      const tool = async (name: string, args: object) => {
        const found = runtime.tools?.().find((item) => item.name === name);
        const result = (await found?.execute(args)) as {
          isError?: boolean;
          output: { text: string }[];
        };
        return { isError: result.isError, text: result.output[0].text };
      };
      const text = await runtime.model({ message, model: this.model, tool });
      return text === null ? { status: "unanswered", reason: "model_error" } : { status: "done", text };
    }
  },
}));

const PRIMARY = "opencode-go/kimi-k3";
const lostResponse = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
const reply = (text: string) => ({ mode: "text", text });

let world: World;
let hangingModel: boolean;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Retry waits move the clock instead of taking time. The model's own time limit never fires,
  // unless a test asks for it.
  const realSetTimeout = globalThis.setTimeout;
  hangingModel = false;
  vi.stubGlobal("setTimeout", (callback: () => void, ms = 0) => {
    if (ms > 60_000 && !hangingModel) return realSetTimeout(callback, ms);
    vi.setSystemTime(Date.now() + ms);
    return realSetTimeout(callback, 0);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const expectOneAnsweredMessage = () => {
  expect(world.messages("in")).toHaveLength(1);
  expect(world.conversation()).toMatchObject({ unread_count: 1, status: "open", ai_paused: 0 });
  expect(world.sends).toHaveLength(1);
  expect(world.messages("out_ai")).toHaveLength(1);
};
const expectHandedToPerson = (reason: RegExp) => {
  expect(world.conversation()).toMatchObject({ status: "pending_human", ai_paused: 1 });
  expect(world.conversation()?.paused_reason).toMatch(reason);
};

describe("inbound recovery", () => {
  beforeEach(async () => void (world = await createWorld()));

  it("answers a message once and ignores redeliveries before and after the answer", async () => {
    await world.receive();
    world.kv.clear(); // The webhook's own duplicate check has expired or not spread yet.
    world.sqlite.exec("DELETE FROM webhook_events");
    await world.receive();
    await world.runJobsUntilIdle();
    world.kv.clear();
    world.sqlite.exec("DELETE FROM webhook_events");
    await world.receive();
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it("asks Zernio to retry when the queue is down, then accepts the retry", async () => {
    world.queueSend.mockRejectedValueOnce(new Error("queue down"));
    expect((await world.webhook()).status).toBe(503);
    expect((await world.receive()).status).toBe(200);
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it.each([
    ["before the agent is reached", /from "webhook_events"/],
    ["while the contact is stored", /insert into "contacts"/],
    ["halfway through storing the message", /insert into "messages_index"/],
    ["when the finished event is logged", /insert into "webhook_events"/],
  ])("recovers from an outage %s", async (_when, match) => {
    world.failD1(match);
    await world.receive();
    await world.runQueue();
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it("counts a message once when two consumers handle it at the same time", async () => {
    await world.webhook();
    world.queue.push({ ...world.queue[0] });
    const [first, second] = world.queue.splice(0);
    world.queue.push(first);
    const one = world.runQueue();
    world.queue.push(second);
    await Promise.all([one, world.runQueue()]);
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it("shows a message nobody could process as waiting for a person", async () => {
    vi.mocked(world.env.CONVERSATION_AGENT.getByName).mockReturnValue({
      enqueueInbound: async () => {
        throw new Error("agent unavailable");
      },
    } as never);
    await world.webhook();
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect((await world.runQueue())[0].delaySeconds).toBeGreaterThan(0);
      expect(world.conversation()).toBeUndefined();
    }
    await world.runQueue();
    expect(world.messages("in")).toHaveLength(1);
    expect(world.conversation()?.unread_count).toBe(1);
    expectHandedToPerson(/could not be processed/);
  });

  it("answers after a restart that lost the scheduled job", async () => {
    await world.receive();
    runtime.jobs.clear();
    world.restartAgent();
    await world.receive({ text: "Hello?" }, "evt_2");
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(1);
    expect(world.conversation()?.unread_count).toBe(2);
  });

  it.each<["live" | "test", number]>([
    ["live", 1],
    ["test", 0],
  ])("takes over messages an older version was holding, in %s mode", async (mode, replies) => {
    await world.receive();
    await world.runJobsUntilIdle();
    const before = world.sends.length;
    world.setProfile("operating_mode", mode);
    // An old row cannot prove who sent the message, so it never passes Test.
    world.setProfile("test_phones_json", JSON.stringify([SENDER]));
    world.doSql.exec(`CREATE TABLE inbound_burst_buffer (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE NOT NULL,
      conversation_id TEXT NOT NULL, account_id TEXT NOT NULL, wa_phone TEXT NOT NULL,
      display_name TEXT, message_type TEXT NOT NULL, text_body TEXT NOT NULL,
      media_r2_key TEXT, received_at INTEGER NOT NULL)`);
    world.doSql.exec(
      `INSERT INTO inbound_burst_buffer (event_id, conversation_id, account_id, wa_phone,
       message_type, text_body, received_at) VALUES ('old_1', ?, ?, ?, 'text', 'Still there?', ?)`,
      CONVERSATION,
      ACCOUNT,
      SENDER,
      Date.now(),
    );
    let asked = "";
    runtime.model = async ({ message }) => {
      asked = message;
      return "Yes";
    };
    world.restartAgent();
    await world.agent.onStart();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(before + replies);
    expect(asked.includes("Still there?")).toBe(replies === 1);
  });

  it("keeps the messages when D1 is down at reply time and answers later", async () => {
    await world.receive();
    world.failD1(/from "agent_profiles"/, 2);
    await world.runJob();
    expect(world.sends).toHaveLength(0);
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it("sends knowledge base queues to ingestion only, prefixed or not", async () => {
    const { processKbIngestJob } = await import("../../kb/ingest");
    for (const name of ["kb-ingest", "preview-kb-ingest"]) {
      world.queue.push({ body: { docId: name }, attempts: 1 });
      await world.runQueue(name);
      expect(processKbIngestJob).toHaveBeenLastCalledWith({ docId: name }, world.env);
    }
    expect(world.env.CONVERSATION_AGENT.getByName).not.toHaveBeenCalled();
    await world.webhook();
    await world.runQueue("preview-wa-inbound");
    expect(processKbIngestJob).toHaveBeenCalledTimes(2);
    expect(world.messages("in")).toHaveLength(1);
  });
});

describe("sending", () => {
  beforeEach(async () => {
    world = await createWorld();
  });

  it("repeats a lost send with the same key and body", async () => {
    world.onSend((attempt) =>
      attempt === 1 ? lostResponse() : Response.json({ data: { messageId: "wamid.1" } }),
    );
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(2);
    expect(world.sends[1]).toEqual(world.sends[0]);
    expect(world.sends[0].key?.length).toBeLessThanOrEqual(255);
    expect(world.messages("out_ai")).toMatchObject([{ id: "wamid.1", delivery_status: "sent" }]);
    expect(world.conversation()).toMatchObject({ status: "open" });
  });

  it("resumes a lost send after a restart without asking the model again", async () => {
    world.onSend(lostResponse);
    await world.receive();
    await world.runJob();
    expect(world.sends).toHaveLength(3);
    world.restartAgent();
    world.onSend(() => Response.json({ id: "wamid.9" }));
    await world.agent.onStart();
    await world.runJobsUntilIdle();
    expect(new Set(world.sends.map((send) => send.key + send.body)).size).toBe(1);
    expect(runtime.models).toEqual([PRIMARY]);
    expect(world.messages("out_ai")).toMatchObject([{ id: "wamid.9" }]);
  });

  it("hands over when a send is never confirmed, and never writes a second answer", async () => {
    world.onSend(lostResponse);
    await world.receive();
    await world.runJobsUntilIdle();
    expect(new Set(world.sends.map((send) => send.key)).size).toBe(1);
    expect(runtime.models).toEqual([PRIMARY]);
    expect(world.messages("out_ai")).toMatchObject([{ delivery_status: "queued" }]);
    expectHandedToPerson(/could not be confirmed/);
  });

  it("does not repeat a send the provider may have delivered before failing", async () => {
    world.onSend(() => new Response("upstream error", { status: 502 }));
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(1);
    expectHandedToPerson(/could not be confirmed/);
  });

  it("waits out a rate limit and hands over a rejected reply", async () => {
    world.onSend((attempt) =>
      attempt === 1
        ? new Response("slow down", { status: 429, headers: { "Retry-After": "1" } })
        : new Response("window closed", { status: 400 }),
    );
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(2);
    expect(world.sends[1].key).toBe(world.sends[0].key);
    expect(world.messages("out_ai")).toMatchObject([{ delivery_status: "failed" }]);
    expectHandedToPerson(/could not be sent/);
  });

  it("does not answer again when the model fails after its tool already replied", async () => {
    runtime.model = async ({ tool }) => {
      expect((await tool("compose_whatsapp_reply", reply("We open at 9"))).isError).toBeFalsy();
      return null;
    };
    await world.receive();
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
    expect(world.sends[0].body).toContain("We open at 9");
    expect(runtime.models).toEqual([PRIMARY]);
  });

  it("stops the model after an unconfirmed tool reply", async () => {
    world.onSend(() => new Response("upstream error", { status: 502 }));
    runtime.model = async ({ tool }) => {
      expect((await tool("compose_whatsapp_reply", reply("First"))).isError).toBe(true);
      expect((await tool("compose_whatsapp_reply", reply("Second"))).isError).toBe(true);
      return "Third";
    };
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(1);
    expectHandedToPerson(/could not be confirmed/);
  });

  it("lets the model correct a rejected tool reply", async () => {
    world.onSend((attempt) =>
      attempt === 1 ? new Response("bad button", { status: 400 }) : Response.json({ id: "wamid.2" }),
    );
    runtime.model = async ({ tool }) => {
      expect((await tool("compose_whatsapp_reply", reply("Broken"))).isError).toBe(true);
      expect((await tool("compose_whatsapp_reply", reply("Fixed"))).isError).toBeFalsy();
      return "";
    };
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends[1].key).not.toBe(world.sends[0].key);
    expect(world.messages("out_ai")).toMatchObject([{ id: "wamid.2", body_preview: "Fixed" }]);
    expect(world.conversation()).toMatchObject({ status: "open", ai_paused: 0 });
  });

  it("does not resend when recording the sent reply fails", async () => {
    await world.receive();
    world.failD1(/insert into "messages_index"/, 3);
    await world.runJobsUntilIdle();
    expectOneAnsweredMessage();
  });

  it("hands over when no model answers", async () => {
    runtime.model = async () => null;
    await world.receive();
    await world.runJobsUntilIdle();
    expect(runtime.models).toHaveLength(2);
    expect(world.sends).toHaveLength(0);
    expectHandedToPerson(/could not answer/);
  });

  it("hands over when the models never finish", async () => {
    hangingModel = true;
    runtime.model = () => new Promise(() => {});
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(0);
    expectHandedToPerson(/could not answer/);
  });

  it("sends the handover message once when the model escalates, even if pausing fails", async () => {
    world.failD1(/update "conversations" set "status"/);
    runtime.model = async ({ tool }) => {
      await tool("crm_escalate_to_human", { reason: "Refund request" }).catch(() => {});
      return "Someone will help you";
    };
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(1);
    expect(world.sends[0].body).toContain("A team member will reply");
    expectHandedToPerson(/Refund request/);
  });
});

describe("who gets a reply", () => {
  const testMode = (testPhones: string[], env = {}) =>
    createWorld({ mode: "test", testPhones, env });

  it.each([
    ["the exact number", [`+${SENDER}`], 1],
    ["the exact number without a plus", [SENDER], 1],
    ["the exact number with spaces", ["+60 12-345 6789"], 1],
    ["a local number", ["0123456789"], 0],
    ["a shared suffix", ["123456789"], 0],
    ["another country code", ["+65123456789"], 0],
    ["no numbers", [], 0],
  ])("in Test mode, with %s listed", async (_name, phones, replies) => {
    world = await testMode(phones as string[]);
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(replies as number);
    expect(world.conversation()).toMatchObject({ unread_count: 1, status: "open" });
  });

  it("never lets an unknown sender or account pass Test", async () => {
    const phones = [SENDER, "60123456780", "601234567801"];
    world = await testMode(phones);
    const hidden = { id: "MY.60123456789", phoneNumber: null };
    await world.receive({ sender: hidden, conversationId: SENDER }, "evt_1");
    await world.receive({ sender: { id: "MY.60123456789", phoneNumber: "MY.60123456789" } }, "evt_2");
    await world.receive({}, "evt_3", {});
    await world.receive({}, "evt_4", { id: "acc_2" });
    await world.runJobsUntilIdle();
    expect(world.messages("in")).toHaveLength(4);
    expect(world.sends).toHaveLength(0);

    world = await testMode(phones, { ZERNIO_DEFAULT_ACCOUNT_ID: "" });
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(0);
  });

  it("answers only the connected account in Live", async () => {
    world = await createWorld();
    await world.receive({}, "evt_1", { id: "acc_2" });
    await world.receive({}, "evt_2", {});
    await world.runJobsUntilIdle();
    expect(world.messages("in")).toHaveLength(2);
    expect(world.sends).toHaveLength(0);
  });

  it.each([
    ["Off is chosen", () => world.setProfile("operating_mode", "off")],
    ["everything is paused", () => void world.kv.set("global:ai_paused", "true")],
    ["the number leaves the test list", () => world.setProfile("test_phones_json", "[]")],
    ["a person takes over", () => world.agent.handleHumanTakeover(CONVERSATION, "manual_pause")],
  ])("sends nothing once %s, before or during the model run", async (_name, change) => {
    for (const during of [false, true]) {
      world = await testMode([SENDER]);
      await world.receive();
      if (during) {
        runtime.model = async ({ tool }) => {
          await change();
          expect((await tool("compose_whatsapp_reply", reply("Too late"))).isError).toBe(true);
          return "Too late as well";
        };
      } else {
        await change();
      }
      await world.runJobsUntilIdle();
      expect(world.sends).toHaveLength(0);
      expect(world.receipt()).toBeNull();
    }
  });

  it("keeps the person's pause when their takeover interrupts a send", async () => {
    world = await createWorld();
    world.onSend(async () => {
      await world.agent.handleHumanTakeover(CONVERSATION, "coexistence:app");
      return Response.json({ id: "wamid.1" });
    });
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.messages("out_ai")).toMatchObject([{ id: "wamid.1" }]);
    expectHandedToPerson(/^coexistence:app$/);
  });

  it("does not let a retried message lose the end of quiet hours", async () => {
    world = await createWorld();
    await world.receive();
    await world.runJobsUntilIdle();
    world.sqlite.exec(
      `UPDATE conversations SET ai_paused = 1, status = 'pending_human', paused_reason = 'Refund',
       updated_at = ${Date.now() - 13 * 3600_000}`,
    );
    world.failD1(/insert into "messages_index"/);
    await world.receive({ text: "Hello again" }, "evt_2");
    await world.runQueue();
    await world.runJobsUntilIdle();
    expect(world.sends).toHaveLength(2);
    expect(world.conversation()).toMatchObject({ status: "open", unread_count: 2 });
  });
});

describe("model choice and test receipt", () => {
  it("answers an existing chat with the model selected now", async () => {
    world = await createWorld();
    await world.receive();
    await world.runJobsUntilIdle();
    world.setProfile("primary_provider", "openai");
    world.setProfile("primary_model", "gpt-4o");
    await world.receive({}, "evt_2");
    await world.runJobsUntilIdle();
    expect(runtime.models).toEqual([PRIMARY, "openai/gpt-4o"]);
    expect(world.conversation()).toMatchObject({ active_provider: "openai", active_model: "gpt-4o" });
  });

  it("records a real answer by the selected model to an allowed test number", async () => {
    world = await createWorld({ mode: "test", testPhones: [`+${SENDER}`] });
    runtime.model = async ({ tool }) => {
      await tool("compose_whatsapp_reply", reply("We open at 9"));
      return "";
    };
    await world.receive();
    await world.runJobsUntilIdle();
    const receipt = world.receipt();
    expect(receipt).toEqual({
      accountId: ACCOUNT,
      phone: SENDER,
      provider: "opencode-go",
      model: "kimi-k3",
      receivedAt: expect.any(Number),
      repliedAt: expect.any(Number),
    });
    expect(receipt?.repliedAt).toBeGreaterThanOrEqual(receipt?.receivedAt as number);
  });

  it.each<[string, () => Promise<World>, (() => void)?]>([
    ["in Live", () => createWorld()],
    ["offline", () => createWorld({ mode: "test", testPhones: [SENDER], env: { ZERNIO_API_KEY: "zrn_replace_me" } })],
    [
      "from the fallback model",
      () => createWorld({ mode: "test", testPhones: [SENDER] }),
      () => {
        runtime.model = async ({ model }) => (model.provider === "opencode-go" ? null : "Fallback");
      },
    ],
    [
      "from a stand-in for an unknown model",
      () => createWorld({ mode: "test", testPhones: [SENDER] }),
      () => world.setProfile("primary_model", "no-such-model"),
    ],
    [
      "that is the fixed handover message",
      () => createWorld({ mode: "test", testPhones: [SENDER] }),
      () => {
        runtime.model = async ({ tool }) => {
          await tool("crm_escalate_to_human", { reason: "Refund" });
          return "";
        };
      },
    ],
    [
      "that was never confirmed",
      () => createWorld({ mode: "test", testPhones: [SENDER] }),
      () => world.onSend(() => new Response("", { status: 502 })),
    ],
  ])("records nothing for a reply %s", async (_name, create, prepare) => {
    world = await create();
    prepare?.();
    await world.receive();
    await world.runJobsUntilIdle();
    expect(world.messages("out_ai")).toHaveLength(1);
    expect(world.receipt()).toBeNull();
  });
});
