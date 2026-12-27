import { getEffectiveMode, type ReplyMode } from "./reply-status";

export const SETUP_STEPS = [
  { id: "demo", title: "Try a demo", short: "Demo" },
  { id: "business", title: "Add your business facts", short: "Facts" },
  { id: "ai", title: "Choose your AI", short: "AI" },
  { id: "whatsapp", title: "Connect WhatsApp", short: "WhatsApp" },
  { id: "test", title: "Test on your phone", short: "Test" },
  { id: "live", title: "Review and go live", short: "Go live" },
] as const;

export type SetupStepId = (typeof SETUP_STEPS)[number]["id"];

export function parseSetupStep(value: unknown): SetupStepId | undefined {
  return SETUP_STEPS.find((step) => step.id === value)?.id;
}

export interface SetupProgressInput {
  globalPaused: boolean;
  setup: {
    operatingMode: ReplyMode;
    whatsappConnected: boolean;
    webhookReady: boolean;
    aiReady: boolean;
    kbReady: boolean;
    lastTestAt: number | null;
  };
  /** The selected model has a key. Only a phone test verifies it, which is the next steps' job. */
  aiConfigured: boolean;
}

/** A connected number must also be verified. The demo is optional and never counts. */
export function getStepDone(input: SetupProgressInput): Record<SetupStepId, boolean> {
  const { setup } = input;
  return {
    demo: false,
    business: setup.kbReady,
    ai: input.aiConfigured || setup.aiReady,
    whatsapp: setup.whatsappConnected && setup.webhookReady,
    test: setup.lastTestAt !== null,
    live: getEffectiveMode(input) === "live",
  };
}

const REQUIRED_STEPS = SETUP_STEPS.filter((step) => step.id !== "demo");

export function getSetupProgress(input: SetupProgressInput): { done: number; total: number } {
  const done = getStepDone(input);
  return {
    done: REQUIRED_STEPS.filter((step) => done[step.id]).length,
    total: REQUIRED_STEPS.length,
  };
}

/** The first unfinished step, other than `current`. Falls back to the final review. */
export function getNextStep(input: SetupProgressInput, current?: SetupStepId): SetupStepId {
  const done = getStepDone(input);
  return REQUIRED_STEPS.find((step) => step.id !== current && !done[step.id])?.id ?? "live";
}

/** Skipping always moves forward: the next unfinished step after `current`, or the review. */
export function getStepAfterSkip(input: SetupProgressInput, current: SetupStepId): SetupStepId {
  const done = getStepDone(input);
  const index = SETUP_STEPS.findIndex((step) => step.id === current);
  return SETUP_STEPS.slice(index + 1).find((step) => !done[step.id])?.id ?? "live";
}

export function formatWhen(timestamp: number | null, now: number): string {
  if (timestamp === null) return "Not yet";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** WhatsApp can only deliver to a public address, so a copy on localhost never receives messages. */
export function isLocalAddress(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  } catch {
    return false;
  }
}
