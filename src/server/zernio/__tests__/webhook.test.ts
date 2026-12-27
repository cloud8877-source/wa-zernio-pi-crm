import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { ZernioWhatsAppClient } from "../client";
import { normalizeZernioWebhook, verifyZernioSignature } from "../webhook";

const SECRET = "whsec_test";
const BODY = '{"event":"message.received"}';
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("hex");

const normalize = (payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
  normalizeZernioWebhook(payload, new Headers(headers));

const received = (message: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
  id: "evt_1",
  event: "message.received",
  account: { id: "acc_1", platform: "whatsapp" },
  message: {
    id: "msg_internal",
    conversationId: "conv_1",
    platform: "whatsapp",
    direction: "incoming",
    text: "Hello",
    sender: { id: "60123456789", phoneNumber: "+60 12-345 6789", name: "Aisyah" },
    attachments: [],
    sentVia: null,
    ...message,
  },
  ...rest,
});

const sent = (message: Record<string, unknown>) =>
  normalize({ ...received({ direction: "outgoing", ...message }), event: "message.sent" });

describe("verifyZernioSignature", () => {
  it("accepts a valid signature with or without the sha256= prefix", async () => {
    for (const header of [sign(BODY), `sha256=${sign(BODY)}`, `SHA256=${sign(BODY)}`]) {
      expect(await verifyZernioSignature(BODY, header, SECRET)).toBe(true);
    }
  });

  it("rejects wrong, truncated and missing signatures, tampered bodies and a missing secret", async () => {
    const good = sign(BODY);
    expect(await verifyZernioSignature(BODY, sign("other"), SECRET)).toBe(false);
    expect(await verifyZernioSignature(BODY, good.slice(0, 10), SECRET)).toBe(false);
    expect(await verifyZernioSignature(`${BODY} `, good, SECRET)).toBe(false);
    expect(await verifyZernioSignature(BODY, null, SECRET)).toBe(false);
    expect(await verifyZernioSignature(BODY, good, "")).toBe(false);
  });
});

describe("normalizeZernioWebhook", () => {
  it("normalizes the nested envelope", () => {
    const attachment = { url: "https://zernio.com/api/v1/whatsapp/media/1", type: "image", mimeType: "image/png" };
    expect(normalize(received({ attachments: [attachment] }))).toMatchObject({
      eventId: "evt_1",
      event: "message.received",
      accountId: "acc_1",
      conversationId: "conv_1",
      messageId: "msg_internal",
      senderPhone: "60123456789",
      senderName: "Aisyah",
      text: "Hello",
      attachment,
      isBotEcho: false,
      isHumanCoexistenceReply: false,
      isGroup: false,
      standby: false,
    });
  });

  it("prefers the platform message id, which the send API also returns", () => {
    expect(normalize(received({ platformMessageId: "wamid.1" }))?.messageId).toBe("wamid.1");
  });

  it("always returns text as a string, falling back to the interactive reply title", () => {
    const interactiveReply = { title: "Book a demo" };
    expect(normalize(received({ text: null }, { metadata: { interactiveReply } }))?.text).toBe("Book a demo");
    expect(normalize(received({ text: "", metadata: { interactiveReply } }))?.text).toBe("Book a demo");
    expect(normalize(received({ text: null }))?.text).toBe("");
  });

  it("does not turn an opaque user id into a phone number", () => {
    const result = normalize(received({ sender: { id: "MY.1234567890123", phoneNumber: null } }));
    expect(result?.senderPhone).toBeUndefined();
    for (const id of ["MY.60123456789", "conv_60123456789"]) {
      const opaque = received({ sender: { id, phoneNumber: id } }, { participantId: "60199999999" });
      expect(normalize(opaque)?.senderPhone).toBeUndefined();
      expect(normalize({ event: "message.received", data: { from: id } })?.senderPhone).toBeUndefined();
    }
  });

  it.each<[string, Record<string, unknown>, string | undefined]>([
    ["a user id without a phone number", { businessScopedUserId: "60123456789" }, undefined],
    ["a user id and a null phone number", { businessScopedUserId: "60123456789", phoneNumber: null }, undefined],
    ["a null phone number", { phoneNumber: null }, undefined],
    ["an empty phone number", { phoneNumber: "" }, undefined],
    ["an invalid phone number", { phoneNumber: "12345" }, undefined],
    ["a user id and a real phone number", { businessScopedUserId: "60123456789", phoneNumber: "+60198765432" }, "60198765432"],
    ["neither field, as in older payloads", {}, "60123456789"],
  ])("reads the phone of a sender with a numeric id and %s", (_name, fields, phone) => {
    const payload = received({ sender: { id: "60123456789", ...fields } }, { participantId: "60199999999" });
    expect(normalize(payload)?.senderPhone).toBe(phone);
  });

  it("gives a redelivery without ids the same event id, but each event its own", () => {
    const { id: _id, ...withoutId } = received();
    expect(normalize(withoutId)?.eventId).toBe(normalize(withoutId)?.eventId);
    expect(normalize({ ...withoutId, event: "message.read" })?.eventId).not.toBe(
      normalize(withoutId)?.eventId,
    );
    const bare = { event: "message.received", data: { from: "60123456789", text: "Hi" } };
    expect(normalize(bare)?.eventId).toBe(normalize(bare)?.eventId);
    expect(normalize({ ...bare, data: { text: "Yo" } })?.eventId).not.toBe(normalize(bare)?.eventId);
  });

  it("normalizes the flat envelope", () => {
    const result = normalize({
      id: "evt_2",
      event: "message.received",
      message: "Hi there",
      data: {
        accountId: "acc_2",
        from: "+1 (555) 010-9999",
        attachmentUrl: "https://cdn.example.com/a.bin",
        attachmentType: "share",
        mimeType: "application/pdf",
      },
    });
    expect(result).toMatchObject({
      accountId: "acc_2",
      senderPhone: "15550109999",
      text: "Hi there",
      attachment: { url: "https://cdn.example.com/a.bin", type: "file", mimeType: "application/pdf" },
    });
    expect(
      normalize({ accountId: "acc_3", participantId: "+60111", data: { text: "From data" } }),
    ).toMatchObject({ accountId: "acc_3", senderPhone: "60111", text: "From data" });
  });

  it("prefers the event and event id headers", () => {
    const result = normalize(received(), {
      "X-Zernio-Event": "message.edited",
      "X-Zernio-Event-Id": "evt_header",
    });
    expect(result).toMatchObject({ event: "message.edited", eventId: "evt_header" });
    expect(normalize(received(), { "webhook-id": "evt_std" })?.eventId).toBe("evt_std");
  });

  it("tells bot echoes from human replies", () => {
    expect(sent({ sentVia: "api" })).toMatchObject({ isBotEcho: true, isHumanCoexistenceReply: false });
    expect(sent({ sentVia: "api", source: "whatsapp_business_app" })?.isHumanCoexistenceReply).toBe(false);
    for (const message of [
      { sentVia: "human" },
      { sentVia: "app" },
      { source: "whatsapp_business_app" },
      { source: "meta_business_agent" },
    ]) {
      expect(sent(message)).toMatchObject({ isBotEcho: false, isHumanCoexistenceReply: true });
    }
    expect(sent({ sentVia: "broadcast" })).toMatchObject({
      isBotEcho: false,
      isHumanCoexistenceReply: false,
    });
    expect(sent({})).toMatchObject({ isBotEcho: false, isHumanCoexistenceReply: false });
  });

  it("does not report the business as the sender of an outgoing message", () => {
    const result = sent({ sender: { id: "acc_1", name: "My Shop", phoneNumber: "+60199999999" } });
    expect(result?.senderName).toBeUndefined();
    expect(result?.senderPhone).toBeUndefined();
  });

  it("reads the delivery status from the event or the flat payload", () => {
    expect(normalize({ ...received(), event: "message.delivered" })?.deliveryStatus).toBe("delivered");
    expect(normalize({ event: "message.status", data: { status: "read" } })?.deliveryStatus).toBe("read");
    expect(normalize(received())?.deliveryStatus).toBeUndefined();
  });

  it("drops test events, synced history and other platforms", () => {
    const source = "coexistence_history";
    for (const payload of [
      received({}, { test: true }),
      received({}, { source }),
      received({ source }),
      received({}, { metadata: { source } }),
      received({ metadata: { source } }),
      received({ platform: "instagram" }),
    ]) {
      expect(normalize(payload)).toBeNull();
    }
  });
});

describe("ZernioWhatsAppClient", () => {
  const KEY = "zrn_live_secret";
  const fetchReturning = (respond: () => Response) =>
    vi.fn<typeof fetch>(async () => respond());

  it("sends offline with a placeholder key", async () => {
    const fetchMock = fetchReturning(() => new Response());
    for (const key of ["", "  ", "zrn_replace_me", "zrn_local_placeholder_1"]) {
      const client = new ZernioWhatsAppClient(key, fetchMock);
      expect(await client.sendConversationMessage("conv", { message: "hi" })).toMatch(/^local_msg_/);
      await client.sendTypingIndicator("conv", "acc");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends with the idempotency key and returns the message id", async () => {
    const fetchMock = fetchReturning(() => Response.json({ data: { messageId: "wamid.1" } }));
    const client = new ZernioWhatsAppClient(KEY, fetchMock);
    expect(await client.sendConversationMessage("a/b", { message: "hi" }, "idem-1")).toBe("wamid.1");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://zernio.com/api/v1/inbox/conversations/a%2Fb/messages");
    expect(init).toMatchObject({ method: "POST", redirect: "manual", body: '{"message":"hi"}' });
    const headers = new Headers(init?.headers);
    expect(headers.get("Idempotency-Key")).toBe("idem-1");
    expect(headers.get("Authorization")).toBe(`Bearer ${KEY}`);
  });

  it("never leaks the key in HTTP or network errors", async () => {
    const http = new ZernioWhatsAppClient(
      KEY,
      fetchReturning(() => new Response(`bad key ${KEY}`, { status: 401 })),
    );
    await expect(http.sendConversationMessage("c", {})).rejects.toThrow(
      "Zernio send failed (401): bad key [redacted]",
    );
    const network = new ZernioWhatsAppClient(KEY, async () => {
      throw new Error(`socket ${KEY}`);
    });
    await expect(network.downloadAttachment("https://zernio.com/x")).rejects.toThrow("socket [redacted]");
    await expect(network.sendTypingIndicator("c", "a")).resolves.toBeUndefined();
  });

  it("times out", async () => {
    const hang: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    await expect(new ZernioWhatsAppClient(KEY, hang, 5).sendConversationMessage("c", {})).rejects.toThrow(
      "timed out",
    );
  });

  it("sends the key only to Zernio when downloading attachments", async () => {
    const fetchMock = fetchReturning(
      () => new Response("img", { headers: { "Content-Type": "image/png" } }),
    );
    const client = new ZernioWhatsAppClient(KEY, fetchMock);
    const file = await client.downloadAttachment("https://zernio.com/api/v1/whatsapp/media/1");
    expect(file.contentType).toBe("image/png");
    expect(new TextDecoder().decode(file.bytes)).toBe("img");
    await client.downloadAttachment("https://zernio.com.evil.example/x");
    const sentKeys = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get("Authorization"));
    expect(sentKeys).toEqual([`Bearer ${KEY}`, null]);
  });
});
