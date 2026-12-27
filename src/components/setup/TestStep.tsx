import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { formatWhen } from "../../lib/onboarding";
import { connectedNumberName, parseTestPhones } from "../../lib/phone";
import { buildTestModeSave } from "../../lib/profile-save";
import { getEffectiveMode } from "../../lib/reply-status";
import { saveAgentProfileFn } from "../../server/functions/app";
import { PauseButton } from "../PauseButton";
import { getTestPhonesProblem, TestPhoneEditor } from "../TestPhoneEditor";
import type { StepProps } from "./types";
import {
  Disclosure,
  FactList,
  Notice,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  StepHeader,
  TEXT_LINK,
  useAction,
} from "./ui";

const POLL_MS = 10_000;
const MAX_POLLS = 18;

export function TestStep({ overview, hub, loadedAt, refresh }: StepProps) {
  const { profile, setup } = overview;
  const mode = getEffectiveMode(overview);
  const savedPhones = parseTestPhones(profile.testPhonesJson);
  const [phones, setPhones] = useState(savedPhones);
  const { busy, error, setError, run } = useAction();
  const check = useAction();
  const number =
    connectedNumberName(setup.whatsappConnected, hub.credentials) ?? "your business number";
  const testing = mode === "test";
  const waiting = testing && setup.lastTestAt === null;

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!waiting) return;
    let polls = 0;
    const timer = window.setInterval(() => {
      polls += 1;
      if (polls >= MAX_POLLS) window.clearInterval(timer);
      if (document.visibilityState === "visible") void refreshRef.current().catch(() => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const changed = phones.join() !== savedPhones.join();

  function handleSave() {
    const problem = getTestPhonesProblem(phones);
    if (problem) {
      setError(problem);
      return;
    }
    void run(async () => {
      await saveAgentProfileFn({ data: buildTestModeSave(profile, phones) });
      await refresh();
    }, "Could not turn on Test mode.");
  }

  return (
    <div className="space-y-5">
      <StepHeader title="Test it on your own phone">
        In Test mode, the AI replies only to the numbers you list here. Customers get no AI reply.
      </StepHeader>

      {!setup.whatsappConnected && (
        <Notice tone="warn" title="Connect WhatsApp first">
          <p>
            <Link to="/setup" search={{ step: "whatsapp" }} className={TEXT_LINK}>
              Connect your number
            </Link>
            , then come back to send a test message.
          </p>
        </Notice>
      )}
      {mode === "live" && (
        <Notice tone="warn" title="Replies are Live now">
          <p>Turning on Test mode stops AI replies to your customers.</p>
        </Notice>
      )}

      <TestPhoneEditor
        phones={phones}
        onChange={(next) => {
          setPhones(next);
          setError(null);
        }}
      />
      {error && <Notice tone="error">{error}</Notice>}

      <div className="flex flex-wrap gap-2">
        {(!testing || changed) && (
          <button type="button" disabled={busy} onClick={handleSave} className={PRIMARY_BUTTON}>
            {busy ? "Saving…" : testing ? "Save test phones" : "Turn on Test mode"}
          </button>
        )}
        {testing && <PauseButton label="Turn replies off" className={SECONDARY_BUTTON} />}
      </div>

      {testing && !changed && (
        <section
          aria-labelledby="test-now"
          className="space-y-3 rounded-2xl border border-sky-200 bg-sky-50/60 p-4"
        >
          <h2 id="test-now" className="text-sm font-bold text-slate-900">
            Test mode is on. Now try it:
          </h2>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-800">
            <li>From your test phone, send a WhatsApp message to {number}.</li>
            <li>Ask something from your facts, such as your opening hours.</li>
            <li>Ask for a person, and check that the AI hands the chat over.</li>
          </ol>
          <button
            type="button"
            disabled={check.busy}
            onClick={() => void check.run(refresh, "Could not check. Please try again.")}
            className={SECONDARY_BUTTON}
          >
            {check.busy ? "Checking…" : "Check for my message"}
          </button>
          {check.error && <Notice tone="error">{check.error}</Notice>}
        </section>
      )}

      <FactList
        items={[
          {
            label: "Last message received",
            value: formatWhen(setup.lastInboundAt, loadedAt),
            ok: setup.lastInboundAt !== null,
          },
          {
            label: "Last successful test reply",
            value: formatWhen(setup.lastTestAt, loadedAt),
            ok: setup.lastTestAt !== null,
          },
        ]}
      />

      <Disclosure summary="Didn't get a reply?">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            {setup.lastInboundAt === null
              ? "The app has not received any message. Check the connection in step 4."
              : "The app has received a message, so the connection works. Check your AI in step 3."}
          </li>
          <li>Check that your number above matches the phone you are using, with its country code.</li>
          <li>
            If you replied to the chat yourself, the AI is paused there. Open{" "}
            <Link to="/inbox" className={TEXT_LINK}>
              WhatsApp Chats
            </Link>{" "}
            and resume it.
          </li>
        </ul>
      </Disclosure>
    </div>
  );
}
