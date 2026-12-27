import { describe, expect, it } from "vitest";
import { describeWebhookHealth } from "../webhook-health";

const url = "https://app.example/api/webhooks/zernio";
const healthy = {
  ok: true,
  found: true,
  active: true,
  accountFilterOk: true,
  receivesMessages: true,
  failureCount: 0,
};

describe("WhatsApp connection check", () => {
  it("shows verified only when the server says so", () => {
    expect(describeWebhookHealth(healthy, true, url).kind).toBe("success");
    expect(describeWebhookHealth(healthy, false, url)).toMatchObject({
      kind: "warn",
      title: "Not verified yet",
    });
  });

  it.each([
    [{ ...healthy, failureCount: 1 }, "1 failed delivery"],
    [{ ...healthy, receivesMessages: false }, "does not include new messages"],
    [{ ...healthy, accountFilterOk: false }, "another number"],
    [{ ok: true, found: false }, "not sending messages"],
  ])("explains what to fix", (health, text) => {
    expect(describeWebhookHealth(health, false, url).detail).toContain(text);
  });

  it("never calls sample mode connected", () => {
    const notice = describeWebhookHealth({ ...healthy, isOfflineDemo: true }, false, url);
    expect(notice.title).toContain("nothing is connected");
  });
});
