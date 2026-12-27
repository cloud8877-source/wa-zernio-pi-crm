import { describe, expect, it } from "vitest";
import { describeSentReply } from "../human-reply";
import { describePreviewSource } from "../preview-source";

const selected = { provider: "anthropic", modelId: "claude-sonnet-5-6" };
const simulated = (reason: string) => ({
  model: "anthropic/claude-sonnet-5-6 (local-simulation)",
  status: "done" as const,
  toolTraces: [
    {
      tool: "[LOCAL-SIMULATION]",
      outputSummary: `Deterministic offline preview used (${reason})`,
    },
  ],
});

describe("preview answer label", () => {
  it("counts only an answer from the selected model as real", () => {
    const source = describePreviewSource(
      { model: "anthropic/claude-sonnet-5-6", status: "done", toolTraces: [] },
      selected,
    );
    expect(source).toMatchObject({ kind: "generated", isRealAnswer: true });
  });

  it("separates a missing key from a provider that failed", () => {
    expect(
      describePreviewSource(
        simulated('No live credentials configured for provider "anthropic"'),
        selected,
      ),
    ).toMatchObject({ kind: "simulated", isRealAnswer: false });
    expect(describePreviewSource(simulated("401 invalid x-api-key"), selected)).toMatchObject({
      kind: "provider_failed",
      isRealAnswer: false,
    });
  });

  it("does not credit the selected model for a backup model's answer", () => {
    const source = describePreviewSource(
      { model: "cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash", status: "done", toolTraces: [] },
      selected,
    );
    expect(source).toMatchObject({ kind: "other_model", isRealAnswer: false });
  });

  it("recognizes Workers AI under its own provider name", () => {
    const source = describePreviewSource(
      { model: "cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash", status: "done", toolTraces: [] },
      { provider: "cloudflare", modelId: "@cf/zai-org/glm-4.7-flash" },
    );
    expect(source.isRealAnswer).toBe(true);
  });

  it("does not call an unanswered run ready", () => {
    const source = describePreviewSource(
      { model: "anthropic/claude-sonnet-5-6", status: "unanswered", toolTraces: [] },
      selected,
    );
    expect(source).toMatchObject({ kind: "unanswered", isRealAnswer: false });
  });
});

describe("human reply result", () => {
  it("says nothing was sent when the reply was simulated", () => {
    const result = describeSentReply({ sent: 1, messageIds: ["local_msg_123"] });
    expect(result.kind).toBe("simulated");
    expect(result.message).toContain("nothing was sent");
  });

  it("keeps the normal message for a delivered reply", () => {
    expect(describeSentReply({ sent: 2, messageIds: ["wamid.1", "wamid.2"] })).toEqual({
      kind: "success",
      message: "Sent 2 messages via Zernio (AI paused for human takeover).",
    });
  });
});
