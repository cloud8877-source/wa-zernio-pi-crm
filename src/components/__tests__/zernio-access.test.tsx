import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ZernioWhatsAppClient } from "../../server/zernio/client";
import { ZernioKeyAccess, ZernioWebhookAccess } from "../ZernioAccess";

describe("Zernio access advice", () => {
  it("names the permission and the areas the key needs", () => {
    const html = renderToStaticMarkup(<ZernioKeyAccess />);
    for (const needed of ["Read and write", "Accounts:", "Messages:", "Webhooks:"]) {
      expect(html).toContain(needed);
    }
  });

  it("lists exactly the events that connecting here subscribes to", async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) =>
      Response.json(init?.method === "POST" ? { webhook: { _id: "wh_1" } } : { webhooks: [] }),
    );
    await new ZernioWhatsAppClient("sk_test", fetchMock as unknown as typeof fetch).connectWebhook({
      webhookUrl: "https://app.example/api/webhooks/zernio",
      secret: "whsec_test",
      accountId: "acc_1",
    });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    const { events } = JSON.parse(String(post?.[1]?.body)) as { events: string[] };

    const html = renderToStaticMarkup(<ZernioWebhookAccess />);
    expect(html.match(/message\.\w+/g)).toEqual(events);
  });
});
