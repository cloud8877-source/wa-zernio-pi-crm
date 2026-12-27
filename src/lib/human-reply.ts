/** The server gives a reply this kind of ID when no real Zernio key is set, so nothing was sent. */
const SIMULATED_ID_PREFIX = "local_msg_";

export function describeSentReply(result: { sent: number; messageIds: readonly string[] }): {
  kind: "success" | "simulated";
  message: string;
} {
  if (result.messageIds.some((id) => id.startsWith(SIMULATED_ID_PREFIX))) {
    return {
      kind: "simulated",
      message:
        "Simulated: nothing was sent to WhatsApp, because no real Zernio key is set. The AI is paused in this chat.",
    };
  }
  return {
    kind: "success",
    message: `Sent ${result.sent} message${result.sent === 1 ? "" : "s"} via Zernio (AI paused for human takeover).`,
  };
}
