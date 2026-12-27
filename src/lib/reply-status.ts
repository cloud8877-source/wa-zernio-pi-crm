import { isTestPhone } from "./phone";

export type ReplyMode = "off" | "test" | "live";
export type StatusTone = "off" | "test" | "live" | "warn";

export interface ReplyStatusInput {
  globalPaused: boolean;
  setup: {
    operatingMode: ReplyMode;
    whatsappConnected: boolean;
    webhookReady: boolean;
    aiReady: boolean;
  };
}

export interface ReplyStatus {
  mode: ReplyMode;
  tone: StatusTone;
  /** Short text for badges. */
  label: string;
  /** One sentence that says who gets an AI reply right now. */
  detail: string;
}

/** The global pause wins over the saved mode. */
export function getEffectiveMode(input: ReplyStatusInput): ReplyMode {
  return input.globalPaused ? "off" : input.setup.operatingMode;
}

export function getReplyStatus(input: ReplyStatusInput): ReplyStatus {
  const mode = getEffectiveMode(input);
  if (mode === "off") {
    return {
      mode,
      tone: "off",
      label: "Off",
      detail: "The AI replies to nobody. New messages still arrive in Chats.",
    };
  }

  const name = mode === "test" ? "Test" : "Live";
  const { whatsappConnected, webhookReady, aiReady } = input.setup;
  if (!whatsappConnected) {
    return {
      mode,
      tone: "warn",
      label: `${name}, can't reply`,
      detail: `${name} is on, but no WhatsApp number is connected, so nobody gets a reply.`,
    };
  }
  if (!webhookReady || !aiReady) {
    const missing = [
      ...(webhookReady ? [] : ["the WhatsApp connection"]),
      ...(aiReady ? [] : ["the selected AI model"]),
    ].join(" and ");
    return {
      mode,
      tone: "warn",
      label: `${name}, not verified`,
      detail: `${name} is on, but ${missing} has not been verified, so replies may fail.`,
    };
  }
  return mode === "test"
    ? {
        mode,
        tone: "test",
        label: "Test",
        detail: "The AI replies only to the phone numbers on your test list.",
      }
    : {
        mode,
        tone: "live",
        label: "Live",
        detail: "The AI replies to every customer who messages your number.",
      };
}

/** Shown when the status could not be loaded. Never guess that replies are on or off. */
export const UNKNOWN_REPLY_STATUS = {
  tone: "warn" as StatusTone,
  label: "Status unavailable",
  detail: "The reply status could not be loaded. Reload the page to check it.",
};

export interface ChatReplyStatus {
  tone: StatusTone;
  label: string;
  detail: string;
}

/** What the AI does in one chat. Workspace-wide limits come before the chat's own setting. */
export function getChatReplyStatus(
  workspace: ReplyStatus | null,
  chat: { aiPaused: boolean; phone: string | null | undefined },
  testPhones: readonly string[],
): ChatReplyStatus {
  if (!workspace) return UNKNOWN_REPLY_STATUS;
  if (workspace.mode === "off") {
    return {
      tone: "off",
      label: "AI off",
      detail: chat.aiPaused
        ? "Replies are off for every chat, and the AI is also paused in this one."
        : "Replies are off for every chat.",
    };
  }
  if (chat.aiPaused) {
    return { tone: "off", label: "AI paused here", detail: "The AI is paused in this chat." };
  }
  if (workspace.mode === "test" && !isTestPhone(chat.phone, testPhones)) {
    return {
      tone: "off",
      label: "Not a test phone",
      detail: "Test mode is on and this number is not on your test list, so the AI won't reply.",
    };
  }
  if (workspace.tone === "warn") {
    return { tone: "warn", label: workspace.label, detail: workspace.detail };
  }
  return workspace.mode === "test"
    ? { tone: "test", label: "AI on (test phone)", detail: "The AI replies to this test phone." }
    : { tone: "live", label: "AI on", detail: "The AI replies in this chat." };
}
