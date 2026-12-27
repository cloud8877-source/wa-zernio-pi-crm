import { describe, expect, it } from "vitest";
import { decodeModel, encodeModel, isModelConfigured, modelOptionsWithCurrent } from "../ai-providers";
import { MCP_CLIENT_GUIDES } from "../mcp-access";
import {
  getNextStep,
  getSetupProgress,
  getStepAfterSkip,
  getStepDone,
  parseSetupStep,
} from "../onboarding";
import { buildGoLiveSave, buildTestModeSave } from "../profile-save";

const fresh = {
  globalPaused: true,
  aiConfigured: false,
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

  it("moves on to the phone test once a key is saved, because that test verifies the AI", () => {
    const ready = {
      ...fresh,
      aiConfigured: true,
      setup: { ...fresh.setup, kbReady: true, whatsappConnected: true, webhookReady: true },
    };
    expect(getNextStep(ready, "ai")).toBe("test");
    expect(getSetupProgress(ready).done).toBe(3);
  });

  it("goes to the next unfinished step after connecting first", () => {
    const connected = {
      ...fresh,
      setup: { ...fresh.setup, whatsappConnected: true, webhookReady: true },
    };
    expect(getNextStep(connected, "whatsapp")).toBe("business");
  });

  it("moves forward when a step is skipped, never back", () => {
    expect(getStepAfterSkip(fresh, "ai")).toBe("whatsapp");
    expect(getStepAfterSkip(fresh, "whatsapp")).toBe("test");
    expect(getStepAfterSkip(fresh, "test")).toBe("live");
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

describe("model setup", () => {
  const hub = (isPlaceholder: boolean, mcpUrl: string) => {
    const key = { isPlaceholder };
    return {
      credentials: {
        keys: {
          OPENCODE_API_KEY: { isPlaceholder: true },
          ANTHROPIC_API_KEY: key,
          OPENAI_API_KEY: { isPlaceholder: true },
          GEMINI_API_KEY: { isPlaceholder: true },
        },
      },
      mcpUrl,
    };
  };

  it("needs the selected provider's own key", () => {
    expect(isModelConfigured("anthropic", hub(false, "https://app.example/mcp"))).toBe(true);
    expect(isModelConfigured("openai", hub(false, "https://app.example/mcp"))).toBe(false);
  });

  it("counts Workers AI only in a deployed app", () => {
    expect(isModelConfigured("cloudflare", hub(true, "https://app.example/mcp"))).toBe(true);
    expect(isModelConfigured("cloudflare", hub(true, "http://localhost:5173/mcp"))).toBe(false);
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
