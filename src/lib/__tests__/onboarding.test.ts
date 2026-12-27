import { describe, expect, it } from "vitest";
import { decodeModel, encodeModel, modelOptionsWithCurrent } from "../ai-providers";
import { MCP_CLIENT_GUIDES } from "../mcp-access";
import { getNextStep, getSetupProgress, getStepDone, parseSetupStep } from "../onboarding";
import { buildGoLiveSave, buildTestModeSave } from "../profile-save";

const fresh = {
  globalPaused: true,
  setup: {
    operatingMode: "off" as const,
    whatsappConnected: false,
    webhookReady: false,
    aiReady: false,
    kbReady: false,
    lastTestAt: null,
  },
};
const profile = {
  systemPrompt: "Be brief.",
  debounceMs: 2500,
  ragNamespace: "shop",
  handoverMessage: "A person will reply.",
  quietHours: 12,
};

describe("setup steps", () => {
  it("starts with nothing done and business facts next", () => {
    expect(getSetupProgress(fresh)).toEqual({ done: 0, total: 5 });
    expect(getNextStep(fresh)).toBe("business");
  });

  it("does not count a saved number until its connection is verified", () => {
    const saved = { ...fresh, setup: { ...fresh.setup, whatsappConnected: true } };
    expect(getStepDone(saved).whatsapp).toBe(false);
  });

  it("goes to the next unfinished step after connecting first", () => {
    const connected = {
      ...fresh,
      setup: { ...fresh.setup, whatsappConnected: true, webhookReady: true },
    };
    expect(getNextStep(connected, "whatsapp")).toBe("business");
  });

  it("does not show a paused Live workspace as live", () => {
    const paused = { ...fresh, setup: { ...fresh.setup, operatingMode: "live" as const } };
    expect(getStepDone(paused).live).toBe(false);
    expect(getStepDone({ ...paused, globalPaused: false }).live).toBe(true);
  });

  it("ignores an unknown step in the address", () => {
    expect(parseSetupStep("live")).toBe("live");
    expect(parseSetupStep("anything")).toBeUndefined();
  });
});

describe("changing who gets replies", () => {
  it("confirms Live only from the final review", () => {
    expect(buildGoLiveSave(profile)).toMatchObject({ operatingMode: "live", confirmLive: true });
    expect(buildTestModeSave(profile, ["+60123456789"])).not.toHaveProperty("confirmLive");
  });

  it("keeps the other saved settings when Test mode is turned on", () => {
    expect(buildTestModeSave(profile, ["+60123456789"])).toEqual({
      ...profile,
      globalPaused: false,
      operatingMode: "test",
      testPhones: ["+60123456789"],
    });
  });
});

describe("model choices", () => {
  it("keeps a saved model that is not in the list", () => {
    const [first] = modelOptionsWithCurrent("openai", "custom-model");
    expect(first).toMatchObject({ provider: "openai", modelId: "custom-model" });
    expect(decodeModel(encodeModel("openai", "custom-model"))).toEqual({
      provider: "openai",
      modelId: "custom-model",
    });
  });
});

describe("assistant settings", () => {
  it.each(MCP_CLIENT_GUIDES)("$label sends the token in a header to this app", (guide) => {
    const snippet = guide.getSnippet("https://app.example/mcp", "mcp_abc");
    expect(snippet).toContain("https://app.example/mcp");
    expect(snippet).toContain("Bearer mcp_abc");
    expect(guide.getSnippet("https://app.example/mcp", null)).toContain("<YOUR_ACCESS_TOKEN>");
  });
});
