import type { AgentProfile } from "../../db/client";
import type * as schema from "../../db/schema";
import { isPlaceholderSecret } from "../settings-crypto";
import { isTestSender } from "./phone";

type Conversation = typeof schema.conversations.$inferSelect;

/** What the provider said about one inbound message. Never filled in from ids or contact records. */
export interface InboundOrigin {
  senderPhone: string | null;
  sourceAccountId: string | null;
}

export interface GateState {
  globalPaused: boolean;
  profile: AgentProfile;
  conversation: Conversation | undefined;
  configuredAccountId: string | undefined;
}

export type GateDenial =
  | "global_pause"
  | "off"
  | "other_account"
  | "not_a_test_sender"
  | "conversation_paused";

/** Why these messages must not get an automatic reply right now, or `null` when they may. */
export function replyDenial(
  state: GateState,
  origins: InboundOrigin[],
  options: { ignoreConversationPause?: boolean } = {},
): GateDenial | null {
  const { profile, conversation } = state;
  if (state.globalPaused) return "global_pause";
  if (profile.operatingMode !== "live" && profile.operatingMode !== "test") return "off";

  const configured = state.configuredAccountId?.trim() ?? "";
  if (profile.operatingMode === "test") {
    if (!configured || origins.some((origin) => origin.sourceAccountId !== configured)) {
      return "other_account";
    }
    if (
      origins.length === 0 ||
      !origins.every((origin) => isTestSender(origin.senderPhone, profile.testPhonesJson))
    ) {
      return "not_a_test_sender";
    }
  } else if (
    configured &&
    !isPlaceholderSecret(configured) &&
    origins.some((origin) => origin.sourceAccountId !== configured)
  ) {
    return "other_account";
  }

  if (conversation?.aiPaused && !options.ignoreConversationPause) return "conversation_paused";
  return null;
}

/** Whether a paused conversation has been quiet long enough for the AI to pick it up again. */
export function quietHoursElapsed(
  conversation: Conversation,
  quietHours: number,
  now: number,
): boolean {
  const pausedByHand =
    conversation.pausedReason === "Paused manually in CRM" ||
    conversation.pausedReason === "manual_pause";
  return quietHours > 0 && !pausedByHand && now - conversation.updatedAt >= quietHours * 3600_000;
}
