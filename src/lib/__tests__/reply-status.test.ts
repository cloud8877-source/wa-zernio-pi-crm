import { describe, expect, it } from "vitest";
import { isTestPhone, normalizeInternationalPhone } from "../phone";
import { getChatReplyStatus, getReplyStatus } from "../reply-status";

const ready = { whatsappConnected: true, webhookReady: true, aiReady: true };
const live = getReplyStatus({
  globalPaused: false,
  setup: { ...ready, operatingMode: "live" },
});
const test = getReplyStatus({
  globalPaused: false,
  setup: { ...ready, operatingMode: "test" },
});
const paused = getReplyStatus({
  globalPaused: true,
  setup: { ...ready, operatingMode: "live" },
});

describe("workspace reply status", () => {
  it("shows Off when a Live workspace is paused", () => {
    expect(paused).toMatchObject({ mode: "off", label: "Off" });
  });

  it("says Live can't reply while no number is connected", () => {
    const status = getReplyStatus({
      globalPaused: false,
      setup: { ...ready, whatsappConnected: false, operatingMode: "live" },
    });
    expect(status).toMatchObject({ mode: "live", tone: "warn", label: "Live, can't reply" });
  });

  it("names the part that has not been verified", () => {
    const status = getReplyStatus({
      globalPaused: false,
      setup: { ...ready, aiReady: false, operatingMode: "test" },
    });
    expect(status.label).toBe("Test, not verified");
    expect(status.detail).toContain("the selected AI model");
    expect(status.detail).not.toContain("WhatsApp connection");
  });
});

describe("reply status in one chat", () => {
  const phone = "+60123456789";

  it("puts the workspace pause before the chat's own setting", () => {
    expect(getChatReplyStatus(paused, { aiPaused: false, phone }, []).label).toBe("AI off");
  });

  it("shows a chat paused for a person while the workspace is Live", () => {
    expect(getChatReplyStatus(live, { aiPaused: true, phone }, []).label).toBe("AI paused here");
  });

  it("shows AI on only for listed phones in Test mode", () => {
    const list = [phone];
    expect(getChatReplyStatus(test, { aiPaused: false, phone: "60123456789" }, list).tone).toBe(
      "test",
    );
    expect(getChatReplyStatus(test, { aiPaused: false, phone: "+60123456780" }, list).label).toBe(
      "Not a test phone",
    );
    expect(getChatReplyStatus(test, { aiPaused: false, phone: null }, list).tone).toBe("off");
  });

  it("does not guess when the workspace status could not be loaded", () => {
    expect(getChatReplyStatus(null, { aiPaused: false, phone }, []).label).toBe(
      "Status unavailable",
    );
  });
});

describe("test phone numbers", () => {
  it.each([
    ["+60 12-345 6789", "+60123456789"],
    [" +1 (415) 555-0100 ", "+14155550100"],
  ])("accepts %s", (input, expected) => {
    expect(normalizeInternationalPhone(input)).toBe(expected);
  });

  it.each(["0123456789", "60123456789", "+0123456789", "+6012345", "+1234567890123456", "+60abc12345678", ""])(
    "rejects %j",
    (input) => {
      expect(normalizeInternationalPhone(input)).toBeNull();
    },
  );

  it("never matches the end of a longer number or an empty sender", () => {
    expect(isTestPhone("+60123456789", ["123456789"])).toBe(false);
    expect(isTestPhone("", ["+60123456789"])).toBe(false);
    expect(isTestPhone(undefined, [""])).toBe(false);
  });
});
