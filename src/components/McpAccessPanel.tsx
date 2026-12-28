import { useRouter } from "@tanstack/react-router";
import { Check, Copy, Wand2 } from "lucide-react";
import { useState } from "react";
import {
  ASSISTANT_PROMPT,
  MCP_CLIENT_GUIDES,
  type McpClientGuide,
  type McpScope,
  SCOPE_DETAILS,
} from "../lib/mcp-access";
import {
  generateMcpTokenFn,
  revokeMcpTokenFn,
  type SettingsHubData,
} from "../server/functions/app";
import { ClaudeDesktopSteps } from "./ClaudeDesktopSteps";
import {
  Disclosure,
  HINT,
  LABEL,
  Notice,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  useAction,
} from "./setup/ui";

const CLIENT_CHOICES = [
  { id: "claude-desktop" as const, label: "Claude Desktop (easiest)" },
  ...MCP_CLIENT_GUIDES,
];

/** The one place to give an AI assistant access, and to change or remove it. */
export function McpAccessPanel({ hub }: { hub: SettingsHubData }) {
  const router = useRouter();
  const { credentials, mcpUrl } = hub;
  const configured = credentials.mcpConfigured;
  const [scope, setScope] = useState<McpScope>("setup");
  const [fullConfirmed, setFullConfirmed] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [clientId, setClientId] = useState<McpClientGuide["id"] | "claude-desktop">(
    "claude-desktop",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  // Claude Desktop has no snippet: it takes the address and token in its own form.
  const client = MCP_CLIENT_GUIDES.find((guide) => guide.id === clientId);
  const snippet = client?.getSnippet(mcpUrl, token) ?? "";

  async function copy(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(id);
      window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 2200);
    } catch {
      setMessage("Your browser blocked copying. Select the text and copy it yourself.");
    }
  }

  function handleGenerate() {
    void run(async () => {
      setMessage(null);
      const result = await generateMcpTokenFn({ data: { rotate: configured, scope } });
      setToken(result.token ?? null);
      setFullConfirmed(false);
      setConfirmRevoke(false);
      setMessage(
        configured
          ? "New token created. The old one no longer works."
          : "Token created. It is shown only once.",
      );
      await router.invalidate();
    }, "Could not create a token.");
  }

  function handleRevoke() {
    void run(async () => {
      setMessage(null);
      await revokeMcpTokenFn();
      setToken(null);
      setConfirmRevoke(false);
      setMessage("Access removed. The token no longer works.");
      await router.invalidate();
    }, "Could not remove access.");
  }

  const copyLabel = (id: string, label: string) => (
    <>
      {copied === id ? (
        <Check className="h-4 w-4 text-[#00a884]" aria-hidden="true" />
      ) : (
        <Copy className="h-4 w-4 text-slate-500" aria-hidden="true" />
      )}
      {copied === id ? "Copied" : label}
    </>
  );

  return (
    <section
      aria-labelledby="assistant-access"
      className="saas-card min-w-0 space-y-4 rounded-2xl p-4 sm:p-5"
    >
      <div className="flex items-start gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#075e54]">
          <Wand2 className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h2 id="assistant-access" className="text-base font-bold text-slate-900">
            AI assistant access (optional)
          </h2>
          <p className="mt-0.5 text-sm leading-relaxed text-slate-600">
            An assistant that supports MCP can help with setup. You can do everything in the app
            without one.
          </p>
        </div>
      </div>

      <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-800">
        Current access:{" "}
        <strong>
          {!configured
            ? "None"
            : credentials.mcpScope
              ? SCOPE_DETAILS[credentials.mcpScope].title
              : "None. Your old token no longer works."}
        </strong>
        {configured && credentials.keys.MCP_BEARER_TOKEN.maskedPreview && (
          <code className="ml-2 font-mono text-xs text-slate-500">
            {credentials.keys.MCP_BEARER_TOKEN.maskedPreview}
          </code>
        )}
      </p>

      {configured && !credentials.mcpScope && (
        <Notice tone="warn" title="Replace your old token">
          <p>
            It was made before access levels were added. Choose the access below, click Replace
            token, then update your assistant&apos;s settings.
          </p>
        </Notice>
      )}

      <fieldset className="space-y-2">
        <legend className={LABEL}>
          {configured ? "Access for a new token" : "What may the assistant do?"}
        </legend>
        {(Object.keys(SCOPE_DETAILS) as McpScope[]).map((id) => {
          const details = SCOPE_DETAILS[id];
          const selected = id === scope;
          return (
            <label
              key={id}
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm ${
                selected
                  ? id === "full"
                    ? "border-amber-400 bg-amber-50/60"
                    : "border-[#00a884] bg-emerald-50/60"
                  : "border-slate-200 bg-white"
              }`}
            >
              <input
                type="radio"
                name="mcp-scope"
                checked={selected}
                onChange={() => {
                  setScope(id);
                  setFullConfirmed(false);
                }}
                className="mt-1 h-4 w-4 shrink-0"
              />
              <span className="min-w-0">
                <span className="font-semibold text-slate-900">
                  {details.title}
                  {id === "setup" && " (recommended)"}
                </span>
                {selected && (
                  <>
                    <span className="mt-1.5 block font-semibold text-slate-700">It can:</span>
                    <ul className="list-disc pl-5 text-slate-700">
                      {details.can.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    {details.cannot.length > 0 && (
                      <>
                        <span className="mt-1.5 block font-semibold text-slate-700">
                          It can&apos;t:
                        </span>
                        <ul className="list-disc pl-5 text-slate-700">
                          {details.cannot.map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
              </span>
            </label>
          );
        })}
      </fieldset>

      {scope === "full" && (
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-slate-900">
          <input
            type="checkbox"
            checked={fullConfirmed}
            onChange={(event) => setFullConfirmed(event.target.checked)}
            className="mt-1 h-5 w-5 shrink-0"
          />
          <span>
            I understand that anyone with this token can read customer chats and change this
            workspace.
          </span>
        </label>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || (scope === "full" && !fullConfirmed)}
          onClick={handleGenerate}
          className={PRIMARY_BUTTON}
        >
          {busy ? "Working…" : configured ? "Replace token" : "Create token"}
        </button>
        {configured && !confirmRevoke && (
          <button type="button" onClick={() => setConfirmRevoke(true)} className={SECONDARY_BUTTON}>
            Remove access
          </button>
        )}
        {configured && confirmRevoke && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={handleRevoke}
              className="inline-flex min-h-11 items-center rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
            >
              Yes, remove access
            </button>
            <button
              type="button"
              onClick={() => setConfirmRevoke(false)}
              className={SECONDARY_BUTTON}
            >
              Keep it
            </button>
          </>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {message && (
        <Notice tone="success">
          <p>{message}</p>
          {token && (
            <>
              <code className="block overflow-x-auto rounded-lg border border-emerald-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 select-all">
                {token}
              </code>
              <button
                type="button"
                onClick={() => void copy("token", token)}
                className={SECONDARY_BUTTON}
              >
                {copyLabel("token", "Copy token")}
              </button>
              <p>Put it in your assistant&apos;s settings, never in a chat message.</p>
            </>
          )}
        </Notice>
      )}

      {configured && (
        <Disclosure summary="Connect your assistant">
          <div role="group" aria-label="Assistant" className="flex flex-wrap gap-1.5">
            {CLIENT_CHOICES.map((guide) => (
              <button
                key={guide.id}
                type="button"
                aria-pressed={guide.id === clientId}
                onClick={() => setClientId(guide.id)}
                className={`min-h-9 rounded-lg px-3 text-xs font-semibold ${
                  guide.id === clientId
                    ? "bg-[#075e54] text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {guide.label}
              </button>
            ))}
          </div>
          {client ? (
            <>
              <p>{client.helper}</p>
              <pre className="overflow-x-auto rounded-lg bg-[#0b1f1c] p-3 font-mono text-xs leading-relaxed text-emerald-100">
                <code>{snippet}</code>
              </pre>
              <button
                type="button"
                onClick={() => void copy("snippet", snippet)}
                className={SECONDARY_BUTTON}
              >
                {copyLabel("snippet", "Copy settings")}
              </button>
            </>
          ) : (
            <ClaudeDesktopSteps
              mcpUrl={mcpUrl}
              token={token}
              onCopy={(id, value) => void copy(id, value)}
              copyLabel={copyLabel}
            />
          )}
          <p className={HINT}>These steps follow each app&apos;s current settings, which may change.</p>
          <p className="pt-2 font-semibold text-slate-900">Then give it this message:</p>
          <pre className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-slate-800">
            {ASSISTANT_PROMPT}
          </pre>
          <button
            type="button"
            onClick={() => void copy("prompt", ASSISTANT_PROMPT)}
            className={SECONDARY_BUTTON}
          >
            {copyLabel("prompt", "Copy message")}
          </button>
        </Disclosure>
      )}
    </section>
  );
}
