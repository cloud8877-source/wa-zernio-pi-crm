import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LiveStep } from "../setup/LiveStep";
import type { StepProps } from "../setup/types";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useRouter: () => ({ invalidate: async () => {} }),
}));
vi.mock("../../server/functions/app", () => ({ saveAgentProfileFn: vi.fn(), pauseAiFn: vi.fn() }));

const NOW = 1_800_000_000_000;

function renderReview(
  setup: Partial<StepProps["overview"]["setup"]>,
  globalPaused = true,
  account = { defaultAccountId: "acc_1", defaultAccountName: "Shop (+60123456789)" as string | null },
): string {
  const props = {
    loadedAt: NOW,
    refresh: async () => {},
    hub: { credentials: account },
    overview: {
      globalPaused,
      profile: { primaryProvider: "anthropic", primaryModel: "claude-sonnet-5-6" },
      setup: {
        operatingMode: "off",
        whatsappConnected: true,
        webhookReady: true,
        aiReady: true,
        kbReady: true,
        webhookVerifiedAt: NOW,
        aiVerifiedAt: NOW,
        lastInboundAt: NOW,
        lastTestAt: NOW - 5 * 60_000,
        canGoLive: true,
        blockers: [],
        ...setup,
      },
    },
  } as unknown as StepProps;
  return renderToStaticMarkup(<LiveStep {...props} />);
}

const goLiveButton = (html: string) => html.match(/<button[^>]*>Go live now<\/button>/)?.[0];

describe("final go-live review", () => {
  it("names the number, shows the last test and waits for confirmation", () => {
    const html = renderReview({});
    expect(html).toContain("Shop (+60123456789)");
    expect(html).toContain("5 min ago");
    expect(goLiveButton(html)).toContain("disabled");
    expect(html).not.toContain("Finish these first");
  });

  it("lists what the server says is missing and locks the confirmation", () => {
    const html = renderReview({ canGoLive: false, blockers: ["Send a test message first."] });
    expect(html).toContain("Send a test message first.");
    expect(html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0]).toContain("disabled");
  });

  it("never shows the example account ID as a number", () => {
    const html = renderReview({ whatsappConnected: false, canGoLive: false }, true, {
      defaultAccountId: "acc_replace_me",
      defaultAccountName: null,
    });
    expect(html).not.toContain("acc_replace_me");
    expect(html).toContain("messages my number.");
    expect(goLiveButton(html)).toContain("disabled");
  });

  it("offers one-click pause instead of go-live while Live", () => {
    const html = renderReview({ operatingMode: "live" }, false);
    expect(html).toContain("Pause all AI replies");
    expect(goLiveButton(html)).toBeUndefined();
  });

  it("offers go-live again after a Live workspace is paused", () => {
    const html = renderReview({ operatingMode: "live" }, true);
    expect(goLiveButton(html)).toBeDefined();
    expect(html).not.toContain("Pause all AI replies");
  });
});
