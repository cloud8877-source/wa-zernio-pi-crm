import type { ZernioWebhookHealth } from "../server/zernio/client";

export interface HealthNotice {
  kind: "success" | "warn" | "error";
  title: string;
  detail: string;
}

/** `verified` comes from the server, which checks more than the health fields alone show. */
export function describeWebhookHealth(
  health: ZernioWebhookHealth,
  verified: boolean,
  url: string,
): HealthNotice {
  if (health.isOfflineDemo) {
    return {
      kind: "warn",
      title: "Sample mode: nothing is connected",
      detail: "No real Zernio key is saved. Add your key to connect a WhatsApp number.",
    };
  }
  if (!health.ok) {
    return {
      kind: "error",
      title: "Zernio could not be checked",
      detail: health.error || "Check your API key, then try again.",
    };
  }
  if (verified) {
    return {
      kind: "success",
      title: "Connection verified",
      detail: "Zernio confirmed that messages for your number go to this app.",
    };
  }
  const warn = (detail: string): HealthNotice => ({ kind: "warn", title: "Not verified yet", detail });
  if (!health.found) return warn(`Zernio is not sending messages to ${url}. Connect the number.`);
  if (!url.startsWith("https://")) {
    return warn("WhatsApp needs a public https:// address. Deploy the app, then connect again.");
  }
  if (!health.active) return warn("The connection is switched off in Zernio. Connect the number again.");
  if (health.accountFilterOk === false) {
    return warn("The connection is for another number. Connect your number again.");
  }
  if (health.receivesMessages === false) {
    return warn("The connection does not include new messages. Connect the number again.");
  }
  if (health.failureCount) {
    return warn(
      `Zernio reports ${health.failureCount} failed deliver${health.failureCount === 1 ? "y" : "ies"} to this app. Check that the app is online, then check again.`,
    );
  }
  return warn("Zernio could not confirm the saved settings. Connect the number again.");
}
