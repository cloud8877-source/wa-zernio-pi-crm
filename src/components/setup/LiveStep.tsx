import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { formatWhen } from "../../lib/onboarding";
import { buildGoLiveSave } from "../../lib/profile-save";
import { getReplyStatus } from "../../lib/reply-status";
import { saveAgentProfileFn } from "../../server/functions/app";
import { PauseButton } from "../PauseButton";
import type { StepProps } from "./types";
import {
  Disclosure,
  FactList,
  Notice,
  PRIMARY_BUTTON,
  StepHeader,
  TEXT_LINK,
  useAction,
} from "./ui";

const PAUSE_ALL_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-rose-800 disabled:opacity-60";

export function LiveStep({ overview, hub, loadedAt, refresh }: StepProps) {
  const { profile, setup } = overview;
  const status = getReplyStatus(overview);
  const live = status.mode === "live";
  const number =
    hub.credentials.defaultAccountName || hub.credentials.defaultAccountId || null;
  const [confirmed, setConfirmed] = useState(false);
  const { busy, error, run } = useAction();

  function handleGoLive() {
    if (!confirmed || !setup.canGoLive) return;
    void run(async () => {
      await saveAgentProfileFn({ data: buildGoLiveSave(profile) });
      setConfirmed(false);
      await refresh();
    }, "Could not go live. Replies did not change.");
  }

  return (
    <div className="space-y-5">
      <StepHeader title={live ? "Your AI is Live" : "Review before you go live"}>
        {live
          ? status.detail
          : "Going live lets the AI answer real customers. Nothing changes until you confirm below."}
      </StepHeader>

      {live && (
        <Notice
          tone={status.tone === "live" ? "success" : "warn"}
          title={status.tone === "live" ? `Answering customers on ${number}` : status.label}
        >
          <p>Turning replies off is immediate. Messages keep arriving in Chats.</p>
          <PauseButton label="Pause all AI replies" className={PAUSE_ALL_BUTTON} />
        </Notice>
      )}

      <FactList
        items={[
          {
            label: "Number that will reply",
            value: setup.whatsappConnected ? (number ?? "Saved") : "None",
            ok: setup.whatsappConnected,
          },
          {
            label: "Connection verified",
            value: formatWhen(setup.webhookVerifiedAt, loadedAt),
            ok: setup.webhookReady,
          },
          {
            label: "AI model",
            value: `${profile.primaryProvider}/${profile.primaryModel}`,
            ok: setup.aiReady,
          },
          {
            label: "Last verified AI answer",
            value: formatWhen(setup.aiVerifiedAt, loadedAt),
            ok: setup.aiReady,
          },
          {
            label: "Business facts",
            value: setup.kbReady ? "Ready" : "None",
            ok: setup.kbReady,
          },
          {
            label: "Last successful test reply",
            value: formatWhen(setup.lastTestAt, loadedAt),
            ok: setup.lastTestAt !== null,
          },
        ]}
      />

      {!live && setup.blockers.length > 0 && (
        <Notice tone="warn" title="Finish these first">
          <ul className="list-disc space-y-1 pl-4">
            {setup.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </Notice>
      )}

      {!live && (
        <div className="space-y-4 rounded-2xl border border-slate-300 bg-white p-4">
          <label
            className={`flex items-start gap-3 text-sm leading-relaxed ${
              setup.canGoLive ? "cursor-pointer text-slate-900" : "text-slate-500"
            }`}
          >
            <input
              type="checkbox"
              checked={confirmed && setup.canGoLive}
              disabled={!setup.canGoLive}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span>
              I have checked the test replies. I want the AI to answer every customer who messages{" "}
              <strong>{number ?? "my number"}</strong>.
            </span>
          </label>
          <button
            type="button"
            disabled={!confirmed || !setup.canGoLive || busy}
            onClick={handleGoLive}
            className={PRIMARY_BUTTON}
          >
            {busy ? "Going live…" : "Go live now"}
          </button>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      )}

      <Disclosure summary="After you go live">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>Use the Pause button at the top of any page to stop every AI reply.</li>
          <li>Reply to a chat yourself and the AI pauses in that chat.</li>
          <li>
            Watch{" "}
            <Link to="/inbox" className={TEXT_LINK}>
              WhatsApp Chats
            </Link>{" "}
            for messages marked Needs a Person. The AI can make mistakes, so check its replies.
          </li>
          <li>
            WhatsApp allows normal replies for 24 hours after a customer&apos;s last message. Later
            replies need an approved template.
          </li>
        </ul>
      </Disclosure>
    </div>
  );
}
