import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  KeyRound,
  PauseCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wand2,
  Webhook,
} from "lucide-react";
import { type KeyboardEvent, useId, useState } from "react";
import {
  type DashboardOverview,
  generateMcpTokenFn,
  getDashboardOverviewFn,
  getSettingsHubFn,
  type SettingsHubData,
} from "../server/functions/app";

type ClientTabId = "claude-desktop" | "chatgpt" | "claude-code" | "codex" | "cursor";

interface ClientSnippetTab {
  id: ClientTabId;
  label: string;
  helper: string;
  getSnippet: (mcpUrl: string, token: string) => string;
}

const CLIENT_TABS: readonly ClientSnippetTab[] = [
  {
    id: "claude-desktop",
    label: "Claude Desktop / Claude.ai",
    helper:
      "In Claude.ai (Settings → Connectors → Add custom connector) paste the Server URL and Bearer token, or add this block to claude_desktop_config.json:",
    getSnippet: (mcpUrl, token) =>
      JSON.stringify(
        {
          mcpServers: {
            "whatsapp-ai-reply": {
              command: "npx",
              args: [
                "mcp-remote",
                mcpUrl,
                "--header",
                `Authorization: Bearer ${token}`,
              ],
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    helper:
      "In ChatGPT Settings → Apps & Connectors → Create Connector, enter these details:",
    getSnippet: (mcpUrl, token) =>
      [
        "Connector Name: WhatsApp AI Reply",
        `MCP Server URL: ${mcpUrl}`,
        "Authentication: Bearer Token",
        `Authorization Header: Bearer ${token}`,
      ].join("\n"),
  },
  {
    id: "claude-code",
    label: "Claude Code",
    helper: "Run this single command in your terminal to connect Claude Code:",
    getSnippet: (mcpUrl, token) =>
      `claude mcp add --transport http whatsapp-ai-reply "${mcpUrl}" \\\n  --header "Authorization: Bearer ${token}"`,
  },
  {
    id: "codex",
    label: "Codex",
    helper: "Add this remote MCP server block to ~/.codex/config.toml:",
    getSnippet: (mcpUrl, token) =>
      [
        "[mcp_servers.whatsapp_ai_reply]",
        `url = "${mcpUrl}"`,
        `http_headers = { Authorization = "Bearer ${token}" }`,
      ].join("\n"),
  },
  {
    id: "cursor",
    label: "Cursor / JSON MCP",
    helper: "Add this entry to .cursor/mcp.json (or any JSON-based MCP client):",
    getSnippet: (mcpUrl, token) =>
      JSON.stringify(
        {
          mcpServers: {
            "whatsapp-ai-reply": {
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${token}`,
              },
            },
          },
        },
        null,
        2,
      ),
  },
];

const MAGIC_SETUP_PROMPT = `Help me set up my WhatsApp AI assistant step by step in plain English.
1. Start by calling get_setup_status and tell me what is already done and what is still missing.
2. Walk me through connecting my Zernio API key, picking my WhatsApp Business number, and connecting the webhook automatically.
3. Interview me briefly about my business (services, prices, opening hours, policies, tone) and save a clean FAQ document with upsert_kb_document.
4. Set a friendly tone and test 3 realistic customer questions using try_whatsapp_reply so I can review the answers.
5. Keep me in Test Mode with my own phone number first, and NEVER switch operatingMode to "live" until I explicitly say yes.`;

export const Route = createFileRoute("/setup")({
  loader: async ({
    context,
  }): Promise<{ overview: DashboardOverview; hub: SettingsHubData } | null> => {
    if (!context.authenticated) return null;
    const [overview, hub] = await Promise.all([
      getDashboardOverviewFn(),
      getSettingsHubFn(),
    ]);
    return { overview, hub };
  },
  component: SetupWizardPage,
});

function SetupWizardPage() {
  const data = Route.useLoaderData();
  if (!data) return null;
  return <SetupWizardContent overview={data.overview} hub={data.hub} />;
}

function SetupWizardContent({
  overview,
  hub,
}: {
  overview: DashboardOverview;
  hub: SettingsHubData;
}) {
  const router = useRouter();
  const tabBaseId = useId();

  const [activeTab, setActiveTab] = useState<ClientTabId>("claude-desktop");
  const [mcpUrl, setMcpUrl] = useState(hub.mcpUrl);
  const [mcpConfigured, setMcpConfigured] = useState(hub.credentials.mcpConfigured);
  const [mcpMasked, setMcpMasked] = useState(
    hub.credentials.keys.MCP_BEARER_TOKEN.maskedPreview,
  );
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const tokenForSnippet = revealedToken ?? "<PASTE_YOUR_SETUP_TOKEN>";
  const selectedClient =
    CLIENT_TABS.find((tab) => tab.id === activeTab) ?? CLIENT_TABS[0];
  const snippetText = selectedClient.getSnippet(mcpUrl, tokenForSnippet);

  async function copyText(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2200);
    } catch {
      setCopiedId(null);
    }
  }

  async function handleGenerateToken(rotate: boolean) {
    setGeneratingToken(true);
    setTokenError(null);
    try {
      const result = await generateMcpTokenFn({ data: { rotate } });
      setMcpConfigured(result.configured);
      setMcpMasked(result.maskedPreview);
      setMcpUrl(result.mcpUrl);
      if (result.token) {
        setRevealedToken(result.token);
      }
      await router.invalidate();
    } catch (err) {
      setTokenError(
        err instanceof Error ? err.message : "Could not generate a setup token right now.",
      );
    } finally {
      setGeneratingToken(false);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % CLIENT_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + CLIENT_TABS.length) % CLIENT_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = CLIENT_TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = CLIENT_TABS[nextIndex];
    setActiveTab(nextTab.id);
    document.getElementById(`${tabBaseId}-tab-${nextTab.id}`)?.focus();
  }

  const { setup } = overview;
  const progressPct = Math.round((setup.stepsCompleted / setup.totalSteps) * 100);

  const checklistSteps = [
    {
      number: 1,
      title: "Connect Zernio Account",
      detail: setup.zernioReady
        ? "API key saved and ready"
        : "Paste your Zernio API key so this app can talk to WhatsApp",
      done: setup.zernioReady,
      icon: KeyRound,
      to: "/settings" as const,
      search: { tab: "whatsapp" as const },
      cta: setup.zernioReady ? "Manage" : "Add Key",
    },
    {
      number: 2,
      title: "Pick Your WhatsApp Number",
      detail: setup.whatsappConnected
        ? hub.credentials.defaultAccountName ||
          hub.credentials.defaultAccountId ||
          "WhatsApp Business number selected"
        : "Choose which WhatsApp Business number the AI should answer",
      done: setup.whatsappConnected,
      icon: Phone,
      to: "/settings" as const,
      search: { tab: "whatsapp" as const },
      cta: setup.whatsappConnected ? "Change" : "Pick Number",
    },
    {
      number: 3,
      title: "Connect Webhook Automatically",
      detail: setup.webhookReady
        ? "Signing secret saved for incoming WhatsApp messages"
        : "Click 1-Click Auto-Connect so customer messages arrive here",
      done: setup.webhookReady,
      icon: Webhook,
      to: "/settings" as const,
      search: { tab: "whatsapp" as const },
      cta: setup.webhookReady ? "Check Health" : "Connect",
    },
    {
      number: 4,
      title: "Choose AI Engine / Key",
      detail: setup.aiReady
        ? `Ready (${hub.profile.primaryProvider} · ${hub.profile.primaryModel})`
        : "Add an AI provider key or use built-in Cloudflare Workers AI",
      done: setup.aiReady,
      icon: Bot,
      to: "/settings" as const,
      search: { tab: "ai" as const },
      cta: setup.aiReady ? "Configure" : "Set AI Key",
    },
    {
      number: 5,
      title: "Add Business Knowledge (Prices & FAQs)",
      detail: setup.kbReady
        ? `${overview.kbDocuments.filter((d) => d.status === "ready").length} ready document(s) indexed`
        : "Add your services, pricing, hours, and refund policy",
      done: setup.kbReady,
      icon: BookOpen,
      to: "/kb" as const,
      search: undefined,
      cta: setup.kbReady ? "View Docs" : "Add FAQ",
    },
  ];

  const modeSummary =
    hub.globalPaused || setup.operatingMode === "off"
      ? {
          label: "Off (Paused)",
          description:
            "AI auto-replies are paused. Incoming WhatsApp messages are still saved in your inbox.",
          badgeClass: "bg-slate-100 text-slate-700 ring-slate-300",
          dotClass: "bg-slate-400",
        }
      : setup.operatingMode === "test"
        ? {
            label: "Test My Phone Only",
            description:
              "AI replies only to phone numbers on your test list — safe for trying everything before going live.",
            badgeClass: "bg-amber-50 text-amber-800 ring-amber-300",
            dotClass: "bg-amber-500",
          }
        : {
            label: "Live (Answering Customers)",
            description:
              "AI automatically replies to incoming customer WhatsApp messages and hands off when needed.",
            badgeClass: "bg-emerald-50 text-[#075e54] ring-emerald-300",
            dotClass: "bg-[#00a884]",
          };

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-3.5 sm:px-5 lg:px-6">
      {/* Live region for copy notifications */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {copiedId ? "Copied to clipboard." : ""}
      </div>

      {/* Slim Dark-Emerald Hero Strip */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#042f2a] via-[#074d44] to-[#0a6b5e] px-5 py-3.5 text-white shadow-md shadow-emerald-950/12">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-12 h-44 w-44 rounded-full bg-emerald-300/15 blur-3xl"
        />
        <div className="relative flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">
                Set Up Your WhatsApp AI in 5 Minutes
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#7ef2d4] ring-1 ring-inset ring-white/20">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                Guided AI Setup
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-emerald-100/85">
              Connect Claude or ChatGPT via MCP to configure everything automatically, or complete
              the 5 steps on the right.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
            <div className="flex items-center gap-2.5 rounded-xl bg-white/10 px-3 py-1.5 ring-1 ring-inset ring-white/15">
              <span className="text-xs font-semibold whitespace-nowrap text-[#7ef2d4] tabular-nums">
                {setup.stepsCompleted}/{setup.totalSteps} Ready
              </span>
              <div
                className="h-2 w-24 overflow-hidden rounded-full bg-black/25 sm:w-28"
                role="progressbar"
                aria-valuenow={setup.stepsCompleted}
                aria-valuemin={0}
                aria-valuemax={setup.totalSteps}
                aria-label="Setup readiness progress"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#00c49a] to-[#7ef2d4] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Link
                to={"/playground" as never}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-[#042f2a] shadow-xs transition hover:bg-emerald-50"
              >
                <span>Try Sample Reply</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                to={"/settings" as never}
                search={{ tab: "whatsapp" } as never}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/12 px-3 text-xs font-semibold text-white ring-1 ring-inset ring-white/20 transition hover:bg-white/20"
              >
                Manual Settings
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Main 12-Col Above-the-Fold Grid */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* Left (7 cols): Flagship AI MCP Assistant Setup */}
        <section
          aria-labelledby="mcp-setup-heading"
          className="saas-card min-w-0 space-y-3.5 rounded-2xl p-4 lg:col-span-7"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#075e54] ring-1 ring-inset ring-emerald-200">
              <Wand2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="mcp-setup-heading"
                  className="text-sm font-bold tracking-tight text-slate-900 sm:text-base"
                >
                  Let Your AI Assistant Set Everything Up (MCP)
                </h2>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-200">
                  Recommended
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                Copy your link and prompt into Claude or ChatGPT to connect WhatsApp, build FAQs,
                and test replies before going live.
              </p>
            </div>
          </div>

          {/* Steps 1 & 2 Side-by-Side Top Row */}
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Step 1: MCP Server Link */}
            <div className="min-w-0 space-y-1.5 rounded-xl border border-slate-200/90 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-wide text-slate-700 uppercase">
                  1. MCP Server Link
                </span>
                <span className="text-[10px] text-slate-500">Streamable HTTP</span>
              </div>
              <div className="flex min-w-0 gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={mcpUrl}
                  aria-label="MCP Server URL"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-[11px] text-slate-800 select-all"
                />
                <button
                  type="button"
                  onClick={() => void copyText("mcp-url", mcpUrl)}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 shadow-2xs transition hover:bg-slate-50"
                >
                  {copiedId === "mcp-url" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Step 2: Personal Setup Token */}
            <div className="min-w-0 space-y-1.5 rounded-xl border border-slate-200/90 bg-slate-50/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-wide text-slate-700 uppercase">
                  2. Personal Setup Token
                </span>
                {mcpConfigured && (
                  <span className="truncate font-mono text-[10px] text-slate-500">
                    {mcpMasked ?? "mcp_••••"}
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] text-slate-600">
                  {mcpConfigured
                    ? "Active token saved securely."
                    : "Create a private access token."}
                </p>
                <button
                  type="button"
                  disabled={generatingToken}
                  onClick={() => void handleGenerateToken(mcpConfigured)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#075e54] px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-[#054a42] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${generatingToken ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>
                    {generatingToken
                      ? "Generating…"
                      : mcpConfigured
                        ? "Rotate Token"
                        : "Generate Token"}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {tokenError && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              {tokenError}
            </p>
          )}

          {revealedToken && (
            <div
              role="status"
              className="space-y-1.5 rounded-xl border border-emerald-300 bg-emerald-50/90 p-3"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#042f2a]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#00a884]" aria-hidden="true" />
                <span>Copy this token now — shown once (already inserted into snippets below)</span>
              </div>
              <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row">
                <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 select-all">
                  {revealedToken}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("mcp-token", revealedToken)}
                  className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#00a884] px-3 text-xs font-semibold text-white transition hover:bg-[#075e54]"
                >
                  {copiedId === "mcp-token" ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy Token</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Compact Client App Tabs + Snippet */}
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-slate-700 uppercase">
                <Terminal className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
                3. Connect Your AI App
              </span>

              <div
                role="tablist"
                aria-label="MCP client setup guides"
                className="flex flex-wrap gap-1 rounded-xl bg-slate-100/90 p-1"
              >
                {CLIENT_TABS.map((tab, idx) => {
                  const selected = tab.id === activeTab;
                  return (
                    <button
                      key={tab.id}
                      id={`${tabBaseId}-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`${tabBaseId}-panel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        selected
                          ? "bg-white text-[#042f2a] shadow-2xs ring-1 ring-slate-200/80"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              id={`${tabBaseId}-panel-${selectedClient.id}`}
              role="tabpanel"
              aria-labelledby={`${tabBaseId}-tab-${selectedClient.id}`}
              className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3"
            >
              <p className="text-[11px] leading-snug text-slate-600">{selectedClient.helper}</p>
              <div className="relative min-w-0">
                <pre className="max-h-40 w-full max-w-full overflow-auto rounded-lg bg-[#0b1f1c] p-3 pr-20 font-mono text-[11px] leading-relaxed text-emerald-100 2xl:max-h-[21rem]">
                  <code>{snippetText}</code>
                </pre>
                <button
                  type="button"
                  onClick={() => void copyText(`snippet-${selectedClient.id}`, snippetText)}
                  className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-md bg-white/12 px-2 py-1 text-[11px] font-semibold text-white ring-1 ring-inset ring-white/15 transition hover:bg-white/20"
                >
                  {copiedId === `snippet-${selectedClient.id}` ? (
                    <>
                      <Check className="h-3 w-3 text-[#7ef2d4]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Step 4: Compact Magic Setup Prompt */}
          <div className="min-w-0 space-y-2 rounded-xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50/75 to-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-bold tracking-wide text-[#075e54] uppercase">
                  4. Magic Setup Prompt
                </span>
                <span className="ml-2 text-[11px] text-slate-600">
                  Paste into Claude or ChatGPT once connected.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void copyText("magic-prompt", MAGIC_SETUP_PROMPT)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#00a884] px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54]"
              >
                {copiedId === "magic-prompt" ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Prompt Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Magic Prompt</span>
                  </>
                )}
              </button>
            </div>
            <pre className="whitespace-pre-wrap rounded-lg border border-emerald-200/80 bg-white p-2.5 font-sans text-[11px] leading-relaxed text-slate-700">
              {MAGIC_SETUP_PROMPT}
            </pre>
          </div>
        </section>

        {/* Right (5 cols): Compact 5-Step Readiness Checklist + Current AI Mode */}
        <div className="min-w-0 space-y-4 lg:col-span-5">
          <section
            aria-labelledby="checklist-heading"
            className="saas-card min-w-0 rounded-2xl p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2
                  id="checklist-heading"
                  className="text-sm font-bold tracking-tight text-slate-900"
                >
                  5-Step Readiness Checklist
                </h2>
                <p className="text-[11px] text-slate-500">
                  Updates automatically as you or your AI finish each step.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-[#075e54] tabular-nums ring-1 ring-inset ring-emerald-200">
                {setup.stepsCompleted}/{setup.totalSteps}
              </span>
            </div>

            <ol className="mt-3 space-y-2">
              {checklistSteps.map((step) => {
                const Icon = step.icon;
                return (
                  <li
                    key={step.number}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition ${
                      step.done
                        ? "border-emerald-200/90 bg-emerald-50/45"
                        : "border-slate-200/90 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                          step.done
                            ? "bg-[#00a884] text-white"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {step.done ? (
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-bold text-slate-400">
                            {step.number}.
                          </span>
                          <p className="truncate text-xs font-semibold text-slate-900">
                            {step.title}
                          </p>
                        </div>
                        <p className="truncate text-[11px] text-slate-500">{step.detail}</p>
                      </div>
                    </div>

                    <Link
                      to={step.to as never}
                      search={step.search as never}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        step.done
                          ? "border border-emerald-200 bg-white text-[#075e54] hover:bg-emerald-50"
                          : "bg-[#075e54] text-white hover:bg-[#054a42]"
                      }`}
                    >
                      {step.cta}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* Current AI Mode Card */}
          <section
            aria-labelledby="mode-status-heading"
            className="saas-card min-w-0 rounded-2xl p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    id="mode-status-heading"
                    className="text-sm font-bold tracking-tight text-slate-900"
                  >
                    Current AI Mode
                  </h2>
                  <div
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${modeSummary.badgeClass}`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${modeSummary.dotClass}`}
                      aria-hidden="true"
                    />
                    <span>{modeSummary.label}</span>
                  </div>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {modeSummary.description}
                </p>
              </div>
              {hub.globalPaused || setup.operatingMode === "off" ? (
                <PauseCircle className="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
              ) : (
                <Circle
                  className="h-5 w-5 shrink-0 fill-[#00a884]/20 text-[#00a884]"
                  aria-hidden="true"
                />
              )}
            </div>

            <div className="mt-3">
              <Link
                to={"/settings" as never}
                search={{ tab: "behavior" } as never}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#075e54] px-3 text-xs font-semibold text-white transition hover:bg-[#054a42]"
              >
                <span>Change Mode or Test Phones</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
