import { createFileRoute } from "@tanstack/react-router";
import {
  Activity,
  ChevronDown,
  Clock,
  Cpu,
  Database,
  FlaskConical,
  GitFork,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { PreviewSourceBadge } from "../components/PreviewSourceBadge";
import { WhatsAppBubblePreview } from "../components/WhatsAppBubblePreview";
import { decodeModel, encodeModel, modelOptionsWithCurrent } from "../lib/ai-providers";
import { describePreviewSource, type PreviewSource } from "../lib/preview-source";
import type { PlaygroundRunResult } from "../server/do/conversation-agent";
import {
  getDashboardOverviewFn,
  runPlaygroundSimulationFn,
} from "../server/functions/app";
import { SUPPORTED_MODEL_OPTIONS } from "../lib/models";
import type { CompiledZernioBubble } from "../server/pi/whatsapp-format";

interface PlaygroundSearch {
  fork?: boolean;
  doKey?: string;
}

interface SimulatedTurn {
  id: string;
  role: "user" | "assistant";
  text?: string;
  bubbles?: CompiledZernioBubble[];
  source?: PreviewSource;
  timeLabel: string;
}

const QUICK_SCENARIOS = [
  {
    label: "Pricing & buttons",
    prompt: "Hi! What are your pricing plans? My shop is Harbor Bakery (owner@harborbakery.example).",
  },
  {
    label: "Menu / catalog list",
    prompt: "Can you show me the full services and options list?",
  },
  {
    label: "Refund handover",
    prompt: "I need to speak with a real person about a refund request.",
  },
];

function stripOuterQuotes(value: string): string {
  return value.trim().replace(/^"+|"+$/g, "");
}

function parseForkParam(value: unknown): boolean | undefined {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const cleaned = stripOuterQuotes(value);
    if (cleaned === "1" || cleaned === "true") return true;
  }
  return undefined;
}

function parseDoKeyParam(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = stripOuterQuotes(value);
  return cleaned.length > 0 ? cleaned : undefined;
}

function createSessionKey(): string {
  return `sbx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatClock(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export const Route = createFileRoute("/playground")({
  validateSearch: (search: Record<string, unknown>): PlaygroundSearch => ({
    fork: parseForkParam(search.fork),
    doKey: parseDoKeyParam(search.doKey),
  }),
  loader: async ({ context }) => {
    const initialSessionKey = createSessionKey();
    if (!context.authenticated) {
      return { profile: null, initialSessionKey };
    }
    try {
      const overview = await getDashboardOverviewFn();
      return { profile: overview.profile, initialSessionKey };
    } catch {
      return { profile: null, initialSessionKey };
    }
  },
  component: PlaygroundPage,
});

function PlaygroundPage() {
  const search = Route.useSearch();
  const { profile, initialSessionKey } = Route.useLoaderData();

  const defaultOption = SUPPORTED_MODEL_OPTIONS[0];
  const savedProvider = profile?.primaryProvider ?? defaultOption.provider;
  const savedModel = profile?.primaryModel ?? defaultOption.modelId;
  const modelOptions = modelOptionsWithCurrent(savedProvider, savedModel);

  const [systemPrompt, setSystemPrompt] = useState(
    profile?.systemPrompt ??
      "You handle inbound WhatsApp inquiries politely and concisely. Qualify leads, answer factual questions using Business Knowledge, and hand over refund requests or requests to speak with a person.",
  );
  const [selectedModel, setSelectedModel] = useState(encodeModel(savedProvider, savedModel));
  const [ragNamespace, setRagNamespace] = useState(profile?.ragNamespace ?? "default");
  const [simulatedWindowClosed, setSimulatedWindowClosed] = useState(false);
  const [forkFromLive, setForkFromLive] = useState(
    Boolean(search.fork && search.doKey),
  );
  const [targetDoKey, setTargetDoKey] = useState(search.doKey ?? "");
  const [sandboxSessionKey, setSandboxSessionKey] = useState(initialSessionKey);

  const [turns, setTurns] = useState<SimulatedTurn[]>([]);
  const [lastResult, setLastResult] = useState<PlaygroundRunResult | null>(null);
  const [composerText, setComposerText] = useState("");
  const [running, setRunning] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const chatEndRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (search.doKey) {
      setTargetDoKey(search.doKey);
      if (search.fork) {
        setForkFromLive(true);
      }
    }
  }, [search.doKey, search.fork]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns, running]);

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || running) return;

    const { provider, modelId } = decodeModel(selectedModel);
    const userTurn: SimulatedTurn = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      text: trimmed,
      timeLabel: formatClock(),
    };

    setTurns((prev) => [...prev, userTurn]);
    setComposerText("");
    setRunning(true);
    setErrorMessage(null);

    try {
      const result = await runPlaygroundSimulationFn({
        data: {
          message: trimmed,
          systemPrompt,
          provider,
          modelId,
          ragNamespace: ragNamespace.trim() || "default",
          simulatedWindowClosed,
          forkFromLive: forkFromLive && Boolean(targetDoKey.trim()),
          targetDoKey: targetDoKey.trim() || undefined,
          sandboxSessionKey,
        },
      });

      const source = describePreviewSource(result, { provider, modelId });
      setLastResult(result);
      setTurns((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "assistant",
          bubbles: result.bubbles,
          source,
          timeLabel: formatClock(),
        },
      ]);
      setStatusAnnouncement(
        `${source.label}. ${result.bubbles.length} message${result.bubbles.length === 1 ? "" : "s"} in the preview.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to run test reply simulation.",
      );
    } finally {
      setRunning(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(composerText);
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      // IME-safe Enter-to-submit (handles Safari keyCode 229 fallback)
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  };

  const handleResetSandbox = () => {
    setSandboxSessionKey(createSessionKey());
    setTurns([]);
    setLastResult(null);
    setErrorMessage(null);
    setStatusAnnouncement("Test conversation cleared.");
  };

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-4 py-3 sm:px-5 lg:h-[calc(100dvh-3rem)] lg:overflow-hidden">
      {/* Compact 1-line top bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-600/20">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Safe Sandbox</span>
          </span>
          <p className="text-xs text-slate-600 sm:text-sm">
            Nothing here goes to customers. A real AI model may charge for each reply.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetSandbox}
          className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-100"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Start Fresh Chat</span>
        </button>
      </div>

      <div aria-live="polite" className="visually-hidden">
        {statusAnnouncement}
      </div>

      {/* Viewport-locked 3-pane emulator layout */}
      <div className="grid min-h-0 flex-1 gap-3.5 lg:grid-cols-12">
        {/* Left pane: Configuration */}
        <section
          aria-labelledby="playground-config-heading"
          className="flex min-h-0 flex-col gap-3.5 overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs max-lg:order-2 lg:col-span-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2
              id="playground-config-heading"
              className="flex items-center gap-2 text-sm font-semibold text-slate-900"
            >
              <FlaskConical className="h-4 w-4 text-[#075e54]" aria-hidden="true" />
              <span>Test Settings</span>
            </h2>
            {profile && (
              <button
                type="button"
                onClick={() => setSystemPrompt(profile.systemPrompt)}
                className="text-xs font-medium text-[#075e54] hover:underline"
              >
                Reset instructions
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pg-model"
              className="block text-xs font-semibold tracking-wide text-slate-700 uppercase"
            >
              AI Model
            </label>
            <select
              id="pg-model"
              name="model"
              value={selectedModel}
              onChange={(event) => setSelectedModel(event.target.value)}
              className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
            >
              {modelOptions.map((opt) => (
                <option
                  key={encodeModel(opt.provider, opt.modelId)}
                  value={encodeModel(opt.provider, opt.modelId)}
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pg-system-prompt"
              className="block text-xs font-semibold tracking-wide text-slate-700 uppercase"
            >
              AI Instructions (Try Changes)
            </label>
            <textarea
              id="pg-system-prompt"
              name="systemPrompt"
              rows={6}
              value={systemPrompt}
              onChange={(event) => setSystemPrompt(event.target.value)}
              className="w-full resize-y rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 shadow-2xs"
              placeholder="Tell the AI how to greet and help your customers…"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pg-rag-ns"
              className="block text-xs font-semibold tracking-wide text-slate-700 uppercase"
            >
              Knowledge Topic Tag
            </label>
            <input
              id="pg-rag-ns"
              name="ragNamespace"
              type="text"
              value={ragNamespace}
              onChange={(event) => setRagNamespace(event.target.value)}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="min-h-10 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 shadow-2xs"
            />
          </div>

          <fieldset className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <legend className="px-1 text-xs font-semibold text-slate-700">
              Practice Scenarios
            </legend>

            <div className="flex items-start gap-2.5">
              <input
                id="pg-window-closed"
                name="simulatedWindowClosed"
                type="checkbox"
                checked={simulatedWindowClosed}
                onChange={(event) => setSimulatedWindowClosed(event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300"
              />
              <div>
                <label
                  htmlFor="pg-window-closed"
                  className="block text-sm font-medium text-slate-800"
                >
                  Pretend 24h window expired
                </label>
                <p className="text-xs text-slate-500">
                  Preview WhatsApp template warnings when a customer hasn't messaged in 24+ hours.
                </p>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-3">
              <div className="flex items-start gap-2.5">
                <input
                  id="pg-fork-live"
                  name="forkFromLive"
                  type="checkbox"
                  checked={forkFromLive}
                  onChange={(event) => setForkFromLive(event.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300"
                />
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="pg-fork-live"
                    className="flex items-center gap-1.5 text-sm font-medium text-slate-800"
                  >
                    <GitFork className="h-3.5 w-3.5 shrink-0 text-[#075e54]" aria-hidden="true" />
                    <span>Copy History from Live Chat</span>
                  </label>
                  <p className="text-xs text-slate-500">
                    Read-only copy so you can test better replies safely. The real chat never
                    changes.
                  </p>
                </div>
              </div>

              {forkFromLive && targetDoKey.trim() && (
                <p className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-[#075e54]">
                  Ready to replay messages from the selected chat.
                </p>
              )}

              <details className="group mt-2.5 rounded-lg border border-slate-200 bg-white">
                <summary className="flex cursor-pointer list-none items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-slate-600 marker:content-none [&::-webkit-details-marker]:hidden">
                  <span>Advanced: Chat reference key</span>
                  <ChevronDown
                    className="h-3.5 w-3.5 text-slate-400 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="border-t border-slate-100 p-2.5">
                  <label
                    htmlFor="pg-target-do"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Paste a chat reference key if copying manually
                  </label>
                  <input
                    id="pg-target-do"
                    name="targetDoKey"
                    type="text"
                    value={targetDoKey}
                    onChange={(event) => setTargetDoKey(event.target.value)}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="account:chat_id"
                    className="mt-1.5 min-h-9 w-full rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
              </details>
            </div>
          </fieldset>

          <div className="space-y-2 border-t border-slate-100 pt-3">
            <p className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
              Quick Prompts
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_SCENARIOS.map((scenario) => (
                <button
                  key={scenario.label}
                  type="button"
                  disabled={running}
                  onClick={() => void sendMessage(scenario.prompt)}
                  className="rounded-full border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-[#075e54] transition-colors hover:bg-emerald-100 disabled:opacity-50"
                >
                  {scenario.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Center pane: Authentic WhatsApp Phone Frame */}
        <section
          aria-label="WhatsApp phone preview"
          className="flex min-h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-300/90 bg-[#efeae2] shadow-sm lg:col-span-5 lg:min-h-0"
        >
          {/* WhatsApp Header */}
          <div className="flex items-center justify-between gap-3 bg-[#075e54] px-4 py-3 text-white">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] font-bold text-white shadow-xs">
                AI
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">WhatsApp AI Preview</p>
                <p className="truncate text-xs text-emerald-100">
                  Practice chat. Nothing is sent.
                </p>
              </div>
            </div>
            {forkFromLive && targetDoKey.trim() && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-emerald-50">
                <GitFork className="h-3 w-3" aria-hidden="true" />
                <span>Copied history</span>
              </span>
            )}
          </div>

          {/* Chat Canvas */}
          <div className="wa-chat-canvas flex-1 space-y-3 overflow-y-auto px-4 py-4">
            <div className="mx-auto max-w-sm rounded-xl bg-amber-50/95 px-3 py-1.5 text-center text-[11px] font-medium text-amber-900 shadow-2xs ring-1 ring-amber-200/80">
              Each answer is labelled, so you can see whether your AI model wrote it.
            </div>

            {turns.length === 0 && (
              <div className="flex flex-col items-center justify-center py-14 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/90 text-[#075e54] shadow-xs">
                  <Sparkles className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-800">
                  Pretend you're a customer
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-600">
                  Type a message below or tap a quick prompt.
                </p>
              </div>
            )}

            {turns.map((turn) =>
              turn.role === "user" ? (
                <div key={turn.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-2 text-sm text-slate-900 shadow-xs ring-1 ring-emerald-900/5">
                    <p className="whitespace-pre-wrap break-words leading-relaxed">{turn.text}</p>
                    <div className="mt-1 flex justify-end">
                      <span className="text-[10px] text-slate-500">{turn.timeLabel}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div key={turn.id} className="space-y-2">
                  {(turn.bubbles ?? []).map((bubble, bIdx) => (
                    <div key={`${turn.id}-b-${bIdx}`} className="flex justify-start">
                      <WhatsAppBubblePreview
                        bubble={bubble}
                        timestampLabel={turn.timeLabel}
                        onQuickReplyTap={(title) => void sendMessage(title)}
                      />
                    </div>
                  ))}
                  {turn.source && <PreviewSourceBadge source={turn.source} />}
                </div>
              ),
            )}

            {running && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-sm bg-white px-3.5 py-2.5 text-xs font-medium text-slate-600 shadow-xs">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#00a884]" />
                  <span>Writing a reply…</span>
                </div>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
              >
                {errorMessage}
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Composer Bar — generous vertical padding so placeholder never clips */}
          <form
            ref={formRef}
            onSubmit={handleSubmit}
            className="flex items-end gap-2 border-t border-slate-200/80 bg-[#f0f2f5] p-3"
          >
            <div className="min-w-0 flex-1">
              <label htmlFor="pg-composer" className="visually-hidden">
                Test customer message
              </label>
              <textarea
                id="pg-composer"
                name="message"
                rows={1}
                value={composerText}
                onChange={(event) => setComposerText(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Type a test customer message…"
                className="block max-h-32 min-h-[48px] w-full resize-none overflow-y-auto rounded-2xl border border-slate-300 bg-white px-4 py-3 text-sm leading-5 text-slate-900 shadow-2xs placeholder:text-slate-400"
              />
            </div>
            <button
              type="submit"
              disabled={running || !composerText.trim()}
              aria-label="Send test message"
              className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white shadow-xs transition-colors hover:bg-[#008f70] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        </section>

        {/* Right pane: Execution Trace & Shadow CRM Inspector */}
        <section
          aria-labelledby="inspector-heading"
          className="flex min-h-0 flex-col gap-3.5 overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs max-lg:order-3 lg:col-span-4"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2
              id="inspector-heading"
              className="flex items-center gap-2 text-sm font-semibold text-slate-900"
            >
              <Activity className="h-4 w-4 text-[#075e54]" aria-hidden="true" />
              <span>Reply Inspector &amp; Sandbox CRM</span>
            </h2>
          </div>

          {!lastResult ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center">
              <p className="text-xs font-medium text-slate-700">No test messages yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Send a message to see reply speed, knowledge lookups, and any pretend CRM updates
                the AI would make.
              </p>
            </div>
          ) : (
            <>
              {/* Metrics summary */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Reply Speed
                  </span>
                  <p className="mt-1 text-base font-bold text-slate-950 tabular-nums">
                    {lastResult.latencyMs} ms
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                  <span className="text-[11px] font-medium text-slate-500">Status</span>
                  <p className="mt-1">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                        lastResult.status === "done"
                          ? "bg-emerald-100 text-[#075e54]"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {lastResult.status}
                    </span>
                  </p>
                </div>

                <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                    Model Used
                  </span>
                  <p className="mt-1 break-all font-mono text-xs font-semibold text-slate-900">
                    {lastResult.model}
                  </p>
                </div>
              </div>

              {/* Shadow CRM Mutations */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-700 uppercase">
                    <Database className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
                    <span>Shadow CRM Diffs</span>
                  </h3>
                  <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                    [SANDBOX]
                  </span>
                </div>

                {lastResult.sandboxDiffs.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5 text-xs text-slate-500">
                    No customer or deal updates proposed on this turn.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {lastResult.sandboxDiffs.map((diff, idx) => (
                      <li
                        key={`${diff.tool}-${idx}`}
                        className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono text-xs font-bold text-indigo-950">
                            {diff.tool}
                          </span>
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-800">
                            [SANDBOX]
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-slate-600">{diff.target}</p>
                        <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-white/90 p-2 font-mono text-[11px] text-slate-800 ring-1 ring-indigo-100">
                          {JSON.stringify(diff.changes, null, 2)}
                        </pre>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Tool Traces */}
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-700 uppercase">
                  <Wrench className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
                  <span>Tool Traces ({lastResult.toolTraces.length})</span>
                </h3>

                {lastResult.toolTraces.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2.5 text-xs text-slate-500">
                    No tool calls recorded for this turn.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {lastResult.toolTraces.map((trace, idx) => {
                      const isLocalSim = trace.tool === "[LOCAL-SIMULATION]";
                      return (
                        <li
                          key={`${trace.tool}-${idx}`}
                          className={`rounded-xl border p-3 ${
                            isLocalSim
                              ? "border-sky-200 bg-sky-50/70"
                              : "border-slate-200 bg-slate-50/70"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-mono text-xs font-bold ${
                                isLocalSim ? "text-sky-900" : "text-slate-900"
                              }`}
                            >
                              {trace.tool}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                              {trace.durationMs} ms
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-700">{trace.outputSummary}</p>
                          <details className="mt-2">
                            <summary className="cursor-pointer text-[11px] font-medium text-[#075e54]">
                              Inspect input JSON
                            </summary>
                            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-900 p-2 font-mono text-[11px] text-slate-100">
                              {JSON.stringify(trace.input, null, 2)}
                            </pre>
                          </details>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Compiled Zernio Payloads */}
              {lastResult.bubbles.length > 0 && (
                <details className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-800">
                    Compiled WhatsApp Payloads ({lastResult.bubbles.length})
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                    {JSON.stringify(
                      lastResult.bubbles.map((b) => ({
                        messageType: b.messageType,
                        warnings: b.warnings,
                        body: b.body,
                      })),
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
