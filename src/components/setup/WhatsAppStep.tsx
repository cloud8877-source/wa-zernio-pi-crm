import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { formatWhen, isLocalAddress } from "../../lib/onboarding";
import { describeAccount } from "../../lib/phone";
import { getEffectiveMode } from "../../lib/reply-status";
import {
  connectZernioNumberFn,
  listZernioNumbersFn,
  saveCredentialsFn,
} from "../../server/functions/app";
import type { ZernioAccount } from "../../server/zernio/client";
import { PauseButton } from "../PauseButton";
import type { StepProps } from "./types";
import {
  Disclosure,
  FactList,
  FIELD,
  HINT,
  LABEL,
  Notice,
  type NoticeTone,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  StepHeader,
  TEXT_LINK,
  useAction,
} from "./ui";

export function WhatsAppStep({ overview, hub, loadedAt, refresh }: StepProps) {
  const { credentials } = hub;
  const { setup } = overview;
  const mode = getEffectiveMode(overview);
  const hasKey = !credentials.keys.ZERNIO_API_KEY.isPlaceholder;
  const [keyInput, setKeyInput] = useState("");
  const [numbers, setNumbers] = useState<ZernioAccount[] | null>(null);
  const [selectedId, setSelectedId] = useState(credentials.defaultAccountId ?? "");
  const [result, setResult] = useState<{ tone: NoticeTone; title: string; text: string } | null>(
    null,
  );
  const load = useAction();
  const connect = useAction();
  const selected = numbers?.find((number) => number.id === selectedId);

  function handleLoad() {
    void load.run(async () => {
      setResult(null);
      const typed = keyInput.trim();
      if (typed) {
        await saveCredentialsFn({ data: { ZERNIO_API_KEY: typed } });
        setKeyInput("");
      }
      const response = await listZernioNumbersFn({ data: {} });
      await refresh();
      if (!response.ok) throw new Error(response.error ?? "Could not load your numbers from Zernio.");
      setNumbers(response.accounts);
      if (!response.accounts.some((a) => a.id === selectedId)) {
        setSelectedId(response.accounts.length === 1 ? response.accounts[0].id : "");
      }
    }, "Could not load your numbers from Zernio.");
  }

  function handleConnect() {
    if (!selected) return;
    void connect.run(async () => {
      setResult(null);
      const name = describeAccount(selected);
      const response = await connectZernioNumberFn({
        data: { accountId: selected.id, accountName: name },
      });
      await refresh();
      if (!response.ok) throw new Error(response.error ?? "Zernio did not accept the connection.");
      const health = response.webhookHealth;
      if (response.action === "local_demo" || health.isOfflineDemo) {
        setResult({
          tone: "warn",
          title: "Sample number only",
          text: "No real Zernio key is saved, so nothing was connected to WhatsApp.",
        });
      } else if (health.ok && health.found && health.active && health.accountFilterOk !== false) {
        setResult({
          tone: "success",
          title: `${name} is connected`,
          text: "Zernio confirmed the connection. Your reply mode did not change.",
        });
      } else {
        setResult({
          tone: "warn",
          title: "Connected, but not verified",
          text: health.error ?? "Zernio could not confirm the connection. Try connecting again.",
        });
      }
    }, "Could not connect this number.");
  }

  return (
    <div className="space-y-5">
      <StepHeader title="Connect your WhatsApp number">
        Zernio links your WhatsApp Business number to this app. Connect the number in your Zernio
        account first, then create an API key there.
      </StepHeader>

      {mode === "off" ? (
        <Notice tone="info">
          <p>Replies are Off. You can connect safely. Messages will arrive, but the AI won&apos;t answer.</p>
        </Notice>
      ) : (
        <Notice tone="warn" title={`Replies are in ${mode === "live" ? "Live" : "Test"} mode`}>
          <p>
            {mode === "live"
              ? "The AI may answer customers as soon as this number is connected."
              : "The AI may answer your test phones as soon as this number is connected."}
          </p>
          <PauseButton label="Turn replies off first" className={SECONDARY_BUTTON} />
        </Notice>
      )}

      {isLocalAddress(hub.webhookUrl) && (
        <Notice tone="warn" title="This copy runs on your computer">
          <p>
            WhatsApp can&apos;t reach it, so messages won&apos;t arrive. Deploy the app first. The{" "}
            <a
              href="https://github.com/cloud8877-source/wa-zernio-pi-crm#2-deploy-to-cloudflare"
              target="_blank"
              rel="noreferrer"
              className={TEXT_LINK}
            >
              deploy guide
            </a>{" "}
            lists the steps.
          </p>
        </Notice>
      )}

      <div className="space-y-2">
        <label htmlFor="setup-zernio-key" className={LABEL}>
          1. Zernio API key
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="setup-zernio-key"
            type="password"
            value={keyInput}
            onChange={(event) => setKeyInput(event.target.value)}
            placeholder={hasKey ? "Saved. Paste a new key to replace it." : "zrn_..."}
            autoComplete="off"
            spellCheck={false}
            className={FIELD}
          />
          <button
            type="button"
            disabled={load.busy || (!hasKey && !keyInput.trim())}
            onClick={handleLoad}
            className={`${PRIMARY_BUTTON} shrink-0`}
          >
            {load.busy ? "Loading…" : hasKey && !keyInput.trim() ? "Show my numbers" : "Save and show my numbers"}
          </button>
        </div>
        <p className={HINT}>The key is encrypted before it is saved. Never paste it into a chat.</p>
        {load.error && <Notice tone="error">{load.error}</Notice>}
      </div>

      {numbers && (
        <fieldset className="space-y-2">
          <legend className={LABEL}>2. Which number should the AI answer?</legend>
          {numbers.length === 0 && (
            <Notice tone="warn">
              <p>
                Zernio has no WhatsApp number on this account. Connect one in Zernio, then load your
                numbers again.
              </p>
            </Notice>
          )}
          {numbers.map((number) => (
            <label
              key={number.id}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-sm transition ${
                number.id === selectedId
                  ? "border-[#00a884] bg-emerald-50/60 ring-2 ring-[#00a884]/20"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <input
                type="radio"
                name="setup-whatsapp-number"
                value={number.id}
                checked={number.id === selectedId}
                onChange={() => setSelectedId(number.id)}
                className="h-4 w-4 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-slate-900">{number.name}</span>
                {number.phone && <span className="block text-slate-600">{number.phone}</span>}
              </span>
              {!number.active && (
                <span className="text-xs font-semibold text-amber-800">Reconnect it in Zernio</span>
              )}
            </label>
          ))}
          {numbers.length > 0 && (
            <button
              type="button"
              disabled={!selected || connect.busy}
              onClick={handleConnect}
              className={PRIMARY_BUTTON}
            >
              {connect.busy ? "Connecting…" : "Connect this number"}
            </button>
          )}
        </fieldset>
      )}

      {connect.error && <Notice tone="error" title="Not connected">{connect.error}</Notice>}
      {result && (
        <Notice tone={result.tone} title={result.title}>
          <p>{result.text}</p>
        </Notice>
      )}

      <FactList
        items={[
          {
            label: "Saved number",
            value: setup.whatsappConnected
              ? credentials.defaultAccountName || credentials.defaultAccountId || "Saved"
              : "None",
            ok: setup.whatsappConnected,
          },
          {
            label: "Connection verified",
            value: formatWhen(setup.webhookVerifiedAt, loadedAt),
            ok: setup.webhookReady,
          },
          {
            label: "Last message received",
            value: formatWhen(setup.lastInboundAt, loadedAt),
            ok: setup.lastInboundAt !== null,
          },
        ]}
      />

      <Disclosure summary="Something not working?">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>If the key is rejected, create a new one in Zernio and paste it again.</li>
          <li>If your number is missing, finish connecting it inside your Zernio account.</li>
          <li>
            If it is verified but no message arrives, send one from another phone, then reload this
            page.
          </li>
          <li>
            To avoid double replies, turn off greeting and away messages in the WhatsApp Business
            app.
          </li>
          <li>
            For a custom address or signing secret, open{" "}
            <Link to="/settings" search={{ tab: "whatsapp" }} className={TEXT_LINK}>
              WhatsApp settings
            </Link>
            .
          </li>
        </ul>
      </Disclosure>
    </div>
  );
}
