import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MessageCircle,
  PauseCircle,
  Phone,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  ListChecks,
  Webhook,
} from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { McpAccessPanel } from "../components/McpAccessPanel";
import { FactList } from "../components/setup/ui";
import { getTestPhonesProblem, TestPhoneEditor } from "../components/TestPhoneEditor";
import {
  AI_PROVIDERS,
  decodeModel,
  encodeModel,
  modelOptionsWithCurrent,
} from "../lib/ai-providers";
import { formatWhen } from "../lib/onboarding";
import { describeAccount, parseTestPhones } from "../lib/phone";
import { getEffectiveMode, type ReplyMode } from "../lib/reply-status";
import {
  checkZernioWebhookHealthFn,
  connectZernioNumberFn,
  type DashboardOverview,
  getDashboardOverviewFn,
  getSettingsHubFn,
  listZernioNumbersFn,
  saveAgentProfileFn,
  saveCredentialsFn,
  saveModelRoutingFn,
  type SettingsHubData,
  testAiProviderKeyFn,
} from "../server/functions/app";
import type {
  CredentialFieldStatus,
  CredentialsStatusSnapshot,
  SecretKeyName,
} from "../server/settings-crypto";
import type { ZernioAccount, ZernioWebhookHealth } from "../server/zernio/client";

type SettingsTab = "whatsapp" | "ai" | "behavior" | "security";

const SETTINGS_TABS: ReadonlyArray<{
  id: SettingsTab;
  label: string;
  shortLabel: string;
  icon: typeof MessageCircle;
}> = [
  { id: "whatsapp", label: "WhatsApp & Zernio", shortLabel: "WhatsApp", icon: MessageCircle },
  { id: "ai", label: "AI Keys & Models", shortLabel: "AI Keys", icon: Bot },
  { id: "behavior", label: "Auto-Reply & Safety", shortLabel: "Auto-Reply", icon: Sliders },
  { id: "security", label: "Security & Assistant Access", shortLabel: "Security", icon: Lock },
];

function normalizeTab(raw: unknown): SettingsTab {
  if (raw === "whatsapp" || raw === "ai" || raw === "behavior" || raw === "security") {
    return raw;
  }
  return "whatsapp";
}

const PERSONA_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  prompt: string;
}> = [
  {
    id: "clinic",
    label: "Dental / Clinic",
    prompt:
      "You are the friendly front-desk assistant for our clinic on WhatsApp. Keep replies warm, clear, and brief. Answer questions about treatments, prices, opening hours, and location using kb_search. Collect the patient's name and preferred day/time for booking. Never give medical diagnoses — if someone describes urgent pain or asks for a doctor, escalate politely using crm_escalate_to_human.",
  },
  {
    id: "retail",
    label: "Online Shop / Retail",
    prompt:
      "You are the helpful WhatsApp store assistant for our shop. Help shoppers check product specs, prices, delivery times, and return policies using kb_search. Keep messages short and easy to scan on a phone. Capture customer details and product interest with crm_update_lead. Escalate order issues, damaged items, or refund requests immediately via crm_escalate_to_human.",
  },
  {
    id: "salon",
    label: "Salon / Booking",
    prompt:
      "You are the welcoming booking concierge for our salon on WhatsApp. Answer questions about services, packages, pricing, and availability using kb_search. Ask for the customer's preferred service, date, time, and name so our team can confirm the slot. If they need to reschedule a paid deposit or ask for a stylist directly, escalate via crm_escalate_to_human.",
  },
  {
    id: "home-services",
    label: "Home Services",
    prompt:
      "You are the reliable WhatsApp coordinator for our home services team. Answer common questions on service coverage, pricing estimates, and warranty using kb_search. Ask for the customer's neighborhood, issue summary, and preferred visit window, and record them using crm_update_lead. For emergency callouts or billing disputes, escalate immediately with crm_escalate_to_human.",
  },
];

function ProviderCost({ provider }: { provider: string }) {
  const info = AI_PROVIDERS.find((item) => item.provider === provider);
  if (!info) return null;
  return (
    <p className="mt-1 text-[11px] leading-snug text-slate-700">
      {info.cost}{" "}
      <a
        href={info.pricingUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={`${info.title} pricing`}
        className="font-semibold text-[#075e54] underline underline-offset-2"
      >
        Pricing
      </a>
    </p>
  );
}

function StatusPill({ status }: { status: CredentialFieldStatus }) {
  if (status.isPlaceholder && status.source !== "unset") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-300">
        Placeholder
      </span>
    );
  }
  if (status.source === "ui") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-300">
        <CheckCircle2 className="h-3 w-3 text-[#00a884]" aria-hidden="true" />
        Saved in Dashboard
      </span>
    );
  }
  if (status.source === "env") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-800 ring-1 ring-inset ring-sky-200">
        From Cloudflare Env
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-inset ring-slate-200">
      Not Set
    </span>
  );
}

interface SettingsPageData {
  hub: SettingsHubData;
  setup: DashboardOverview["setup"];
  loadedAt: number;
}

export const Route = createFileRoute("/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => {
    const raw = search.tab;
    if (raw === "whatsapp" || raw === "ai" || raw === "behavior" || raw === "security") {
      return { tab: raw };
    }
    return {};
  },
  loader: async ({ context }): Promise<SettingsPageData | null> => {
    if (!context.authenticated) return null;
    const [hub, overview] = await Promise.all([getSettingsHubFn(), getDashboardOverviewFn()]);
    return { hub, setup: overview.setup, loadedAt: Date.now() };
  },
  component: SettingsPage,
});

function SettingsPage() {
  const loaderData = Route.useLoaderData();
  const search = Route.useSearch();
  if (!loaderData) return null;
  return <SettingsHubContent {...loaderData} initialTab={normalizeTab(search.tab)} />;
}

function SettingsHubContent({
  hub,
  setup,
  loadedAt,
  initialTab,
}: SettingsPageData & { initialTab: SettingsTab }) {
  const router = useRouter();
  const navigate = useNavigate({ from: "/settings" });
  const tabBaseId = useId();

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Shared state
  const [credentials, setCredentials] = useState<CredentialsStatusSnapshot>(hub.credentials);
  const [webhookUrl, setWebhookUrl] = useState(hub.webhookUrl);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Tab 1: WhatsApp & Zernio
  const [zernioKeyInput, setZernioKeyInput] = useState("");
  const [showZernioKey, setShowZernioKey] = useState(false);
  const [savingZernioKey, setSavingZernioKey] = useState(false);
  const [zernioKeyFeedback, setZernioKeyFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const [loadingNumbers, setLoadingNumbers] = useState(false);
  const [numbers, setNumbers] = useState<ZernioAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState(
    hub.credentials.defaultAccountId ?? "",
  );
  const [selectedAccountName, setSelectedAccountName] = useState(
    hub.credentials.defaultAccountName ?? "",
  );

  const [publicBaseUrlInput, setPublicBaseUrlInput] = useState(
    hub.credentials.publicWebhookBaseUrl ?? "",
  );
  const [webhookSecretInput, setWebhookSecretInput] = useState("");
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [savingWebhookFields, setSavingWebhookFields] = useState(false);
  const [connectingWebhook, setConnectingWebhook] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [webhookStatusBanner, setWebhookStatusBanner] = useState<{
    kind: "success" | "warn" | "error";
    title: string;
    detail: string;
  } | null>(null);

  // Tab 2: AI Keys & Models
  const [aiKeyInputs, setAiKeyInputs] = useState<Record<string, string>>({});
  const [visibleAiKeys, setVisibleAiKeys] = useState<Record<string, boolean>>({});
  const [savingAiKey, setSavingAiKey] = useState<Record<string, boolean>>({});
  const [testingProvider, setTestingProvider] = useState<Record<string, boolean>>({});
  const [aiFeedback, setAiFeedback] = useState<
    Record<string, { kind: "success" | "error"; text: string }>
  >({});

  const [primaryValue, setPrimaryValue] = useState(
    encodeModel(
      hub.profile.primaryProvider || "opencode-go",
      hub.profile.primaryModel || "kimi-k3",
    ),
  );
  const [fallbackValue, setFallbackValue] = useState(
    encodeModel(
      hub.profile.fallbackProvider || "cloudflare",
      hub.profile.fallbackModel || "@cf/zai-org/glm-4.7-flash",
    ),
  );
  const [savingModels, setSavingModels] = useState(false);
  const [modelsFeedback, setModelsFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Tab 3: Auto-Reply & Safety
  // Only holds an unsaved choice, so pausing from the header is never undone by a later save here.
  const savedMode = getEffectiveMode({ globalPaused: hub.globalPaused, setup });
  const [modeChoice, setModeChoice] = useState<Exclude<ReplyMode, "live"> | null>(null);
  const operatingMode: ReplyMode = modeChoice ?? savedMode;
  const [testPhones, setTestPhones] = useState<string[]>(() =>
    parseTestPhones(hub.profile.testPhonesJson),
  );
  const [systemPrompt, setSystemPrompt] = useState(hub.profile.systemPrompt);
  const [handoverMessage, setHandoverMessage] = useState(
    hub.profile.handoverMessage ||
      "Thanks for your message! A team member will reply to you here shortly.",
  );
  const [quietHours, setQuietHours] = useState(
    Math.min(168, Math.max(0, hub.profile.quietHours ?? 12)),
  );
  const [debounceMs, setDebounceMs] = useState(
    Math.min(10_000, Math.max(500, hub.profile.debounceMs || 2500)),
  );
  const [ragNamespace, setRagNamespace] = useState(hub.profile.ragNamespace || "default");
  const [savingBehavior, setSavingBehavior] = useState(false);
  const [behaviorFeedback, setBehaviorFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const primaryOptions = useMemo(
    () => modelOptionsWithCurrent(hub.profile.primaryProvider, hub.profile.primaryModel),
    [hub.profile.primaryProvider, hub.profile.primaryModel],
  );
  const fallbackOptions = useMemo(
    () => modelOptionsWithCurrent(hub.profile.fallbackProvider, hub.profile.fallbackModel),
    [hub.profile.fallbackProvider, hub.profile.fallbackModel],
  );

  function selectTab(nextTab: SettingsTab) {
    setActiveTab(nextTab);
    void navigate({ search: { tab: nextTab }, replace: true });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % SETTINGS_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = SETTINGS_TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex].id;
    selectTab(nextTab);
    document.getElementById(`${tabBaseId}-tab-${nextTab}`)?.focus();
  }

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

  // --- Tab 1 Handlers ---
  async function handleSaveZernioKey(value: string | null) {
    setSavingZernioKey(true);
    setZernioKeyFeedback(null);
    try {
      const res = await saveCredentialsFn({ data: { ZERNIO_API_KEY: value } });
      setCredentials(res.credentials);
      if (value) setZernioKeyInput("");
      setZernioKeyFeedback({
        kind: "success",
        text: value
          ? "Zernio API key saved securely (encrypted in your workspace)."
          : "Saved Zernio API key cleared.",
      });
      await router.invalidate();
    } catch (err) {
      setZernioKeyFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save Zernio API key.",
      });
    } finally {
      setSavingZernioKey(false);
    }
  }

  async function handleLoadZernioNumbers() {
    setLoadingNumbers(true);
    setZernioKeyFeedback(null);
    try {
      // Save first if the owner typed a new key so subsequent connect works seamlessly.
      if (zernioKeyInput.trim()) {
        const saved = await saveCredentialsFn({
          data: { ZERNIO_API_KEY: zernioKeyInput.trim() },
        });
        setCredentials(saved.credentials);
      }
      const result = await listZernioNumbersFn({
        data: { apiKey: zernioKeyInput.trim() || undefined },
      });
      if (!result.ok) {
        setZernioKeyFeedback({
          kind: "error",
          text: result.error || "Could not load WhatsApp numbers from Zernio.",
        });
        return;
      }
      setNumbers(result.accounts);
      // With several numbers, the owner has to pick the one that will reply.
      if (result.accounts.length === 1 && !selectedAccountId) {
        setSelectedAccountId(result.accounts[0].id);
        setSelectedAccountName(describeAccount(result.accounts[0]));
      }
      setZernioKeyFeedback({
        kind: "success",
        text:
          result.accounts.length > 0
            ? `Found ${result.accounts.length} WhatsApp Business number(s). Pick one below.`
            : "Key connected, but no WhatsApp Business numbers were found in this Zernio account yet.",
      });
      if (zernioKeyInput.trim()) setZernioKeyInput("");
    } catch (err) {
      setZernioKeyFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to reach Zernio.",
      });
    } finally {
      setLoadingNumbers(false);
    }
  }

  function handleAutoGenerateWebhookSecret() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    setWebhookSecretInput(`whsec_${hex}`);
    setShowWebhookSecret(true);
  }

  async function handleSaveWebhookOverrides() {
    setSavingWebhookFields(true);
    setWebhookStatusBanner(null);
    try {
      const payload: Partial<Record<SecretKeyName, string | null>> = {
        PUBLIC_WEBHOOK_BASE_URL: publicBaseUrlInput.trim() || null,
      };
      if (webhookSecretInput.trim()) {
        payload.ZERNIO_WEBHOOK_SECRET = webhookSecretInput.trim();
      }
      const res = await saveCredentialsFn({ data: payload });
      setCredentials(res.credentials);
      const nextBase = (publicBaseUrlInput.trim() || window.location.origin).replace(/\/+$/, "");
      setWebhookUrl(`${nextBase}/api/webhooks/zernio`);
      setWebhookStatusBanner({
        kind: "success",
        title: "Webhook settings saved",
        detail: "Your webhook URL and signing secret are now updated in your workspace.",
      });
      await router.invalidate();
    } catch (err) {
      setWebhookStatusBanner({
        kind: "error",
        title: "Could not save webhook settings",
        detail: err instanceof Error ? err.message : "Please check the URL format and try again.",
      });
    } finally {
      setSavingWebhookFields(false);
    }
  }

  function describeHealthBanner(health: ZernioWebhookHealth, url: string) {
    if (health.isOfflineDemo) {
      return {
        kind: "warn" as const,
        title: "Sample mode: nothing is connected",
        detail: `Using a placeholder Zernio key — no live network calls are made. Paste your real Zernio API key above to connect ${url} for real WhatsApp messages.`,
      };
    }
    if (!health.ok) {
      return {
        kind: "error" as const,
        title: "Could not verify webhook health",
        detail: health.error || "Zernio could not be reached. Check your API key.",
      };
    }
    if (!health.found) {
      return {
        kind: "warn" as const,
        title: "Webhook not registered on Zernio yet",
        detail: `No Zernio webhook points to ${url}. Click 1-Click Auto-Connect Webhook to create it automatically.`,
      };
    }
    if (!health.active || health.accountFilterOk === false) {
      return {
        kind: "warn" as const,
        title: "Webhook needs repair",
        detail:
          "A webhook was found, but it is inactive or not listening to your selected WhatsApp number. Click 1-Click Auto-Connect to repair it.",
      };
    }
    return {
      kind: "success" as const,
      title: "Connection verified by Zernio",
      detail: `Listening at ${url}${health.failureCount ? ` (${health.failureCount} recent failure(s))` : " (0 failures)"}.`,
    };
  }

  async function handleConnectWebhook() {
    if (!selectedAccountId.trim()) {
      setWebhookStatusBanner({
        kind: "error",
        title: "Pick a WhatsApp number first",
        detail: 'Click "Test Key & Load Numbers" above and choose your WhatsApp Business number.',
      });
      return;
    }

    setConnectingWebhook(true);
    setWebhookStatusBanner(null);
    try {
      const res = await connectZernioNumberFn({
        data: {
          accountId: selectedAccountId.trim(),
          accountName: selectedAccountName.trim() || undefined,
          publicBaseUrl: publicBaseUrlInput.trim() || undefined,
          webhookSecret: webhookSecretInput.trim() || undefined,
        },
      });
      setWebhookUrl(res.webhookUrl);
      if (!res.ok) {
        setWebhookStatusBanner({
          kind: "error",
          title: "Webhook connection failed",
          detail: res.error || "Zernio rejected the webhook registration.",
        });
      } else {
        setWebhookStatusBanner(describeHealthBanner(res.webhookHealth, res.webhookUrl));
      }
      const refreshed = await getSettingsHubFn();
      setCredentials(refreshed.credentials);
      await router.invalidate();
    } catch (err) {
      setWebhookStatusBanner({
        kind: "error",
        title: "Auto-connect failed",
        detail: err instanceof Error ? err.message : "Unexpected error while connecting webhook.",
      });
    } finally {
      setConnectingWebhook(false);
    }
  }

  async function handleCheckHealth() {
    setCheckingHealth(true);
    setWebhookStatusBanner(null);
    try {
      const health = await checkZernioWebhookHealthFn({
        data: { publicBaseUrl: publicBaseUrlInput.trim() || undefined },
      });
      setWebhookUrl(health.webhookUrl);
      setWebhookStatusBanner(describeHealthBanner(health, health.webhookUrl));
    } catch (err) {
      setWebhookStatusBanner({
        kind: "error",
        title: "Health check failed",
        detail: err instanceof Error ? err.message : "Could not check webhook health.",
      });
    } finally {
      setCheckingHealth(false);
    }
  }

  // --- Tab 2 Handlers ---
  async function handleSaveAiKey(provider: string, keyName: SecretKeyName, value: string | null) {
    setSavingAiKey((prev) => ({ ...prev, [provider]: true }));
    setAiFeedback((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    try {
      const res = await saveCredentialsFn({ data: { [keyName]: value } });
      setCredentials(res.credentials);
      if (value) {
        setAiKeyInputs((prev) => ({ ...prev, [provider]: "" }));
      }
      setAiFeedback((prev) => ({
        ...prev,
        [provider]: {
          kind: "success",
          text: value ? "Key saved securely." : "Saved key cleared.",
        },
      }));
      await router.invalidate();
    } catch (err) {
      setAiFeedback((prev) => ({
        ...prev,
        [provider]: {
          kind: "error",
          text: err instanceof Error ? err.message : "Could not save API key.",
        },
      }));
    } finally {
      setSavingAiKey((prev) => ({ ...prev, [provider]: false }));
    }
  }

  async function handleTestAiProvider(provider: string) {
    setTestingProvider((prev) => ({ ...prev, [provider]: true }));
    setAiFeedback((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    try {
      const typed = aiKeyInputs[provider]?.trim() || undefined;
      const result = await testAiProviderKeyFn({ data: { provider, apiKey: typed } });
      setAiFeedback((prev) => ({
        ...prev,
        [provider]: {
          kind: result.ok ? "success" : "error",
          text: result.message,
        },
      }));
    } catch (err) {
      setAiFeedback((prev) => ({
        ...prev,
        [provider]: {
          kind: "error",
          text: err instanceof Error ? err.message : "Connection test failed.",
        },
      }));
    } finally {
      setTestingProvider((prev) => ({ ...prev, [provider]: false }));
    }
  }

  async function handleSaveModels(event: FormEvent) {
    event.preventDefault();
    const primary = decodeModel(primaryValue);
    const fallback = decodeModel(fallbackValue);
    setSavingModels(true);
    setModelsFeedback(null);
    try {
      await saveModelRoutingFn({
        data: {
          primaryProvider: primary.provider,
          primaryModel: primary.modelId,
          fallbackProvider: fallback.provider,
          fallbackModel: fallback.modelId,
        },
      });
      setModelsFeedback({
        kind: "success",
        text: "AI models saved. Your reply mode did not change.",
      });
      await router.invalidate();
    } catch (err) {
      setModelsFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save model selections.",
      });
    } finally {
      setSavingModels(false);
    }
  }

  // --- Tab 3 Handlers ---
  async function handleSaveBehavior(event: FormEvent) {
    event.preventDefault();
    const cleanPrompt = systemPrompt.trim();
    const cleanHandover = handoverMessage.trim();
    if (!cleanPrompt) {
      setBehaviorFeedback({ kind: "error", text: "AI instructions cannot be empty." });
      return;
    }
    if (!cleanHandover) {
      setBehaviorFeedback({ kind: "error", text: "Human handover message cannot be empty." });
      return;
    }
    const phonesProblem = operatingMode === "test" ? getTestPhonesProblem(testPhones) : null;
    if (phonesProblem) {
      setBehaviorFeedback({ kind: "error", text: phonesProblem });
      return;
    }

    setSavingBehavior(true);
    setBehaviorFeedback(null);

    try {
      await saveAgentProfileFn({
        data: {
          systemPrompt: cleanPrompt,
          debounceMs: Math.round(debounceMs),
          ragNamespace: ragNamespace.trim() || "default",
          globalPaused: operatingMode === "off",
          operatingMode,
          testPhones,
          handoverMessage: cleanHandover,
          quietHours: Math.min(168, Math.max(0, Math.round(quietHours))),
        },
      });
      setModeChoice(null);
      const modeText =
        operatingMode === "off"
          ? "AI replies are off."
          : operatingMode === "test"
            ? `Test mode is on for ${testPhones.length} phone number(s).`
            : "AI replies are still Live.";
      setBehaviorFeedback({ kind: "success", text: `Saved! ${modeText}` });
      await router.invalidate();
    } catch (err) {
      setBehaviorFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save auto-reply settings.",
      });
    } finally {
      setSavingBehavior(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-3.5 sm:px-5 lg:px-6">
      <h1 className="sr-only">Settings &amp; Keys</h1>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {copiedId ? "Copied to clipboard." : ""}
      </div>

      {/* Compact Top Toolbar: 4-Tab Segmented Control + Inline Quick Setup Link */}
      <div className="flex flex-col gap-2 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Settings sections"
          className="grid flex-1 grid-cols-2 gap-1 sm:grid-cols-4 lg:flex lg:flex-wrap lg:items-center"
        >
          {SETTINGS_TABS.map((tab, index) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`${tabBaseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`${tabBaseId}-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
                className={`flex min-h-9 items-center justify-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  selected
                    ? "bg-[#075e54] text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 shrink-0 ${selected ? "text-[#7ef2d4]" : "text-slate-400"}`}
                  aria-hidden="true"
                />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <Link
          to={"/setup" as never}
          className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-200 transition hover:bg-emerald-100"
        >
          <ListChecks className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
          <span>Open guided setup</span>
        </Link>
      </div>

      {/* TAB 1: WhatsApp & Zernio */}
      {activeTab === "whatsapp" && (
        <div
          id={`${tabBaseId}-panel-whatsapp`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-whatsapp`}
          className="grid items-start gap-4 lg:grid-cols-12"
        >
          {/* Left Column (5 cols): Zernio API Key + Number Picker + Coexistence Card */}
          <div className="min-w-0 space-y-4 lg:col-span-5">
            {/* Step 1: Zernio API Key & Step 2: Pick WhatsApp Business Number */}
            <section className="saas-card space-y-3.5 rounded-2xl p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#075e54]">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">1. Zernio API Key</h2>
                    <p className="text-[11px] text-slate-600">
                      Links your WhatsApp Business number. Encrypted before saving.
                    </p>
                  </div>
                </div>
                <StatusPill status={credentials.keys.ZERNIO_API_KEY} />
              </div>

              {credentials.keys.ZERNIO_API_KEY.maskedPreview && (
                <p className="text-[11px] text-slate-500">
                  Saved key:{" "}
                  <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
                    {credentials.keys.ZERNIO_API_KEY.maskedPreview}
                  </code>
                </p>
              )}

              <div className="space-y-2">
                <div className="relative">
                  <label htmlFor="zernio-api-key" className="sr-only">
                    Zernio API Key
                  </label>
                  <input
                    id="zernio-api-key"
                    type={showZernioKey ? "text" : "password"}
                    value={zernioKeyInput}
                    onChange={(e) => setZernioKeyInput(e.target.value)}
                    placeholder="Paste Zernio API key (e.g. zrn_live_...)"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-10 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowZernioKey((v) => !v)}
                    aria-label={showZernioKey ? "Hide API key" : "Show API key"}
                    className="absolute inset-y-0 right-1 flex w-8 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
                  >
                    {showZernioKey ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={savingZernioKey || !zernioKeyInput.trim()}
                    onClick={() => void handleSaveZernioKey(zernioKeyInput.trim())}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#075e54] px-3 text-xs font-semibold text-white transition hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{savingZernioKey ? "Saving…" : "Save Key"}</span>
                  </button>

                  {credentials.keys.ZERNIO_API_KEY.source === "ui" && (
                    <button
                      type="button"
                      disabled={savingZernioKey}
                      onClick={() => void handleSaveZernioKey(null)}
                      className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={loadingNumbers}
                    onClick={() => void handleLoadZernioNumbers()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#00a884] px-3 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loadingNumbers ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>{loadingNumbers ? "Loading…" : "Test Key & Load Numbers"}</span>
                  </button>
                </div>
              </div>

              {zernioKeyFeedback && (
                <div
                  role={zernioKeyFeedback.kind === "error" ? "alert" : "status"}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                    zernioKeyFeedback.kind === "success"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                      : "border-rose-200 bg-rose-50 text-rose-900"
                  }`}
                >
                  {zernioKeyFeedback.kind === "success" ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00a884]" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" aria-hidden="true" />
                  )}
                  <span>{zernioKeyFeedback.text}</span>
                </div>
              )}

              {/* Step 2: Pick WhatsApp Business Number */}
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
                    2. Pick WhatsApp Business Number
                  </h3>
                  {credentials.defaultAccountId && (
                    <span className="truncate text-[11px] text-slate-500">
                      Default:{" "}
                      <strong className="font-semibold text-slate-800">
                        {credentials.defaultAccountName || credentials.defaultAccountId}
                      </strong>
                    </span>
                  )}
                </div>

                {numbers.length > 0 ? (
                  <div
                    role="radiogroup"
                    aria-label="WhatsApp Business numbers"
                    className="space-y-2"
                  >
                    {numbers.map((acct) => {
                      const checked = selectedAccountId === acct.id;
                      return (
                        <label
                          key={acct.id}
                          className={`flex cursor-pointer items-start justify-between gap-2.5 rounded-xl border p-2.5 transition ${
                            checked
                              ? "border-[#00a884] bg-emerald-50/60 ring-2 ring-[#00a884]/20"
                              : "border-slate-200 bg-white hover:border-slate-300"
                          }`}
                        >
                          <span className="flex min-w-0 items-start gap-2">
                            <input
                              type="radio"
                              name="zernio-whatsapp-number"
                              value={acct.id}
                              checked={checked}
                              onChange={() => {
                                setSelectedAccountId(acct.id);
                                setSelectedAccountName(describeAccount(acct));
                              }}
                              className="mt-0.5 h-4 w-4 shrink-0"
                            />
                            <span className="min-w-0">
                              <span className="block truncate text-xs font-semibold text-slate-900">
                                {acct.name}
                              </span>
                              {acct.phone && (
                                <span className="block font-mono text-[11px] text-slate-600">
                                  {acct.phone}
                                </span>
                              )}
                              <span className="block truncate font-mono text-[10px] text-slate-400">
                                ID: {acct.id}
                              </span>
                            </span>
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              acct.active
                                ? "bg-emerald-100 text-[#075e54]"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {acct.active ? "Active" : "Needs Reconnect"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-600">
                    <div className="flex items-center gap-2">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span>
                        Click <strong>Test Key &amp; Load Numbers</strong> above to fetch your
                        connected WhatsApp Business numbers.
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Compact 3-Bullet Coexistence Reminder Card */}
            <section className="rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50/60 to-white p-3.5">
              <h2 className="text-xs font-bold tracking-wide text-[#042f2a] uppercase">
                WhatsApp Business Coexistence Tips
              </h2>
              <ul className="mt-2 space-y-1.5 text-[11px] leading-snug text-slate-700">
                <li className="flex items-start gap-2">
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00a884]"
                    aria-hidden="true"
                  />
                  <span>
                    Turn <strong>OFF</strong> <em>Greeting</em> &amp; <em>Away Messages</em> in
                    your WhatsApp Business phone app to avoid duplicate replies.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00a884]"
                    aria-hidden="true"
                  />
                  <span>
                    Replying from your phone pauses AI automatically for that chat during your
                    Quiet Hours.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00a884]"
                    aria-hidden="true"
                  />
                  <span>
                    Use <strong>Test Mode</strong> with your own number before you go live.
                  </span>
                </li>
              </ul>
            </section>
          </div>

          {/* Right Column (7 cols): Incoming Message Webhook */}
          <section className="saas-card min-w-0 space-y-4 rounded-2xl p-4 sm:p-5 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#075e54]">
                  <Webhook className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    3. Incoming Message Webhook
                  </h2>
                  <p className="text-xs text-slate-600">
                    Sends new WhatsApp messages to this app. Connecting does not turn replies on.
                  </p>
                </div>
              </div>
              <StatusPill status={credentials.keys.ZERNIO_WEBHOOK_SECRET} />
            </div>

            <FactList
              items={[
                {
                  label: "Saved number",
                  value: credentials.defaultAccountName || credentials.defaultAccountId || "None",
                  ok: Boolean(credentials.defaultAccountId),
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

            {/* Webhook URL (Read-Only Copyable) */}
            <div className="space-y-1">
              <label
                htmlFor="webhook-url-readonly"
                className="block text-xs font-semibold text-slate-700"
              >
                Webhook URL
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="webhook-url-readonly"
                  type="text"
                  readOnly
                  value={webhookUrl}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-800 select-all"
                />
                <button
                  type="button"
                  onClick={() => void copyText("webhook-url", webhookUrl)}
                  className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  {copiedId === "webhook-url" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <span>Copy URL</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Public Base URL + Signing Secret */}
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label
                  htmlFor="public-base-url"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Public HTTPS Base URL{" "}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  id="public-base-url"
                  type="url"
                  value={publicBaseUrlInput}
                  onChange={(e) => setPublicBaseUrlInput(e.target.value)}
                  placeholder="https://your-app.workers.dev"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884]"
                />
                <p className="text-[11px] text-slate-500">
                  Leave blank to use this site&apos;s address, or enter a custom HTTPS domain.
                </p>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="webhook-signing-secret"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Webhook Signing Secret
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoGenerateWebhookSecret}
                    className="text-[11px] font-semibold text-[#075e54] hover:underline"
                  >
                    Auto-Generate
                  </button>
                </div>
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <input
                      id="webhook-signing-secret"
                      type={showWebhookSecret ? "text" : "password"}
                      value={webhookSecretInput}
                      onChange={(e) => setWebhookSecretInput(e.target.value)}
                      placeholder={
                        credentials.keys.ZERNIO_WEBHOOK_SECRET.maskedPreview ||
                        "Auto-generated on connect"
                      }
                      autoComplete="off"
                      spellCheck={false}
                      className="h-9 w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-9 pl-3 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowWebhookSecret((v) => !v)}
                      aria-label={showWebhookSecret ? "Hide secret" : "Show secret"}
                      className="absolute inset-y-0 right-1 flex w-7 items-center justify-center text-slate-400 hover:text-slate-700"
                    >
                      {showWebhookSecret ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {webhookSecretInput.trim() && (
                    <button
                      type="button"
                      onClick={() => void copyText("webhook-secret", webhookSecretInput.trim())}
                      aria-label="Copy webhook signing secret"
                      className="inline-flex h-9 items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 text-slate-600 hover:bg-slate-50"
                    >
                      {copiedId === "webhook-secret" ? (
                        <Check className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">
                  Verifies requests come from Zernio. Generated automatically if left blank.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={connectingWebhook}
                onClick={() => void handleConnectWebhook()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {connectingWebhook ? "Connecting…" : "1-Click Auto-Connect Webhook"}
                </span>
              </button>

              <button
                type="button"
                disabled={checkingHealth}
                onClick={() => void handleCheckHealth()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${checkingHealth ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>{checkingHealth ? "Checking…" : "Check Webhook Health"}</span>
              </button>

              <button
                type="button"
                disabled={savingWebhookFields}
                onClick={() => void handleSaveWebhookOverrides()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{savingWebhookFields ? "Saving…" : "Save URL & Secret"}</span>
              </button>
            </div>

            {webhookStatusBanner && (
              <div
                role={webhookStatusBanner.kind === "error" ? "alert" : "status"}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                  webhookStatusBanner.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                    : webhookStatusBanner.kind === "warn"
                      ? "border-amber-200 bg-amber-50 text-amber-950"
                      : "border-rose-200 bg-rose-50 text-rose-950"
                }`}
              >
                {webhookStatusBanner.kind === "success" ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#00a884]"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertTriangle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      webhookStatusBanner.kind === "warn" ? "text-amber-600" : "text-rose-600"
                    }`}
                    aria-hidden="true"
                  />
                )}
                <div>
                  <p className="font-semibold">{webhookStatusBanner.title}</p>
                  <p className="mt-0.5 leading-relaxed opacity-90">{webhookStatusBanner.detail}</p>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: AI Keys & Models */}
      {activeTab === "ai" && (
        <div
          id={`${tabBaseId}-panel-ai`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-ai`}
          className="space-y-4"
        >
          {/* Top Compact Horizontal Model Routing Bar */}
          <form
            onSubmit={(e) => void handleSaveModels(e)}
            className="saas-card space-y-2.5 rounded-2xl p-3.5"
          >
            <div className="grid gap-3 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-5">
                <label
                  htmlFor="settings-primary-model"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Main AI Model
                </label>
                <select
                  id="settings-primary-model"
                  value={primaryValue}
                  onChange={(e) => setPrimaryValue(e.target.value)}
                  className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-[#00a884]"
                >
                  {primaryOptions.map((option) => (
                    <option
                      key={encodeModel(option.provider, option.modelId)}
                      value={encodeModel(option.provider, option.modelId)}
                    >
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-4">
                <label
                  htmlFor="settings-fallback-model"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Backup AI Model
                </label>
                <select
                  id="settings-fallback-model"
                  value={fallbackValue}
                  onChange={(e) => setFallbackValue(e.target.value)}
                  className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-[#00a884]"
                >
                  {fallbackOptions.map((option) => (
                    <option
                      key={encodeModel(option.provider, option.modelId)}
                      value={encodeModel(option.provider, option.modelId)}
                    >
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <button
                  type="submit"
                  disabled={savingModels}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#00a884] px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingModels ? "Saving…" : "Save Model Routing"}</span>
                </button>
              </div>
            </div>

            {modelsFeedback && (
              <div
                role={modelsFeedback.kind === "error" ? "alert" : "status"}
                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                  modelsFeedback.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                {modelsFeedback.kind === "success" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
                )}
                <span>{modelsFeedback.text}</span>
              </div>
            )}
          </form>

          <FactList
            items={[
              {
                label: "Last verified answer from the main model",
                value: formatWhen(setup.aiVerifiedAt, loadedAt),
                ok: setup.aiReady,
              },
            ]}
          />

          {/* 5 Compact Provider Cards in 3-Col Desktop Grid */}
          <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
            {/* Built-in Cloudflare Workers AI Card */}
            <section className="saas-card flex flex-col justify-between gap-3 rounded-2xl p-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#075e54]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <h2 className="text-sm font-bold text-slate-900">Cloudflare Workers AI</h2>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-200">
                    No key needed
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  No extra account or key. Works once the app is deployed to Cloudflare.
                </p>
                <ProviderCost provider="cloudflare" />
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={Boolean(testingProvider.cloudflare)}
                  onClick={() => void handleTestAiProvider("cloudflare")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${testingProvider.cloudflare ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>{testingProvider.cloudflare ? "Checking…" : "Test Connection"}</span>
                </button>

                {aiFeedback.cloudflare && (
                  <p
                    role={aiFeedback.cloudflare.kind === "error" ? "alert" : "status"}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                      aiFeedback.cloudflare.kind === "success"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-rose-200 bg-rose-50 text-rose-900"
                    }`}
                  >
                    {aiFeedback.cloudflare.text}
                  </p>
                )}
              </div>
            </section>

            {/* 4 External AI Provider Cards */}
            {AI_PROVIDERS.map((card) => {
              if (!card.key) return null;
              const { name: keyName, placeholder } = card.key;
              const fieldStatus = credentials.keys[keyName];
              const inputVal = aiKeyInputs[card.provider] ?? "";
              const isVisible = Boolean(visibleAiKeys[card.provider]);
              const isSaving = Boolean(savingAiKey[card.provider]);
              const isTesting = Boolean(testingProvider[card.provider]);
              const feedback = aiFeedback[card.provider];

              return (
                <section
                  key={card.provider}
                  className="saas-card flex flex-col justify-between gap-3 rounded-2xl p-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900">{card.title}</h3>
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          {card.description}
                        </p>
                        <ProviderCost provider={card.provider} />
                      </div>
                      <StatusPill status={fieldStatus} />
                    </div>

                    {fieldStatus.maskedPreview && (
                      <p className="text-[11px] text-slate-500">
                        Saved:{" "}
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
                          {fieldStatus.maskedPreview}
                        </code>
                      </p>
                    )}

                    <div className="relative">
                      <label htmlFor={`ai-key-${card.provider}`} className="sr-only">
                        {card.title} API Key
                      </label>
                      <input
                        id={`ai-key-${card.provider}`}
                        type={isVisible ? "text" : "password"}
                        value={inputVal}
                        onChange={(e) =>
                          setAiKeyInputs((prev) => ({
                            ...prev,
                            [card.provider]: e.target.value,
                          }))
                        }
                        placeholder={placeholder}
                        autoComplete="off"
                        spellCheck={false}
                        className="h-9 w-full rounded-lg border border-slate-200 bg-white py-1.5 pr-9 pl-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleAiKeys((prev) => ({
                            ...prev,
                            [card.provider]: !prev[card.provider],
                          }))
                        }
                        aria-label={
                          isVisible
                            ? `Hide ${card.title} API key`
                            : `Show ${card.title} API key`
                        }
                        className="absolute inset-y-0 right-1 flex w-7 items-center justify-center text-slate-400 hover:text-slate-700"
                      >
                        {isVisible ? (
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={isSaving || !inputVal.trim()}
                        onClick={() =>
                          void handleSaveAiKey(card.provider, keyName, inputVal.trim())
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#075e54] px-2.5 text-xs font-semibold text-white transition hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isSaving ? "Saving…" : "Save"}</span>
                      </button>

                      {fieldStatus.source === "ui" && (
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveAiKey(card.provider, keyName, null)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-600 transition hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Clear</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => void handleTestAiProvider(card.provider)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isTesting ? "animate-spin" : ""}`}
                          aria-hidden="true"
                        />
                        <span>{isTesting ? "Testing…" : "Test Connection"}</span>
                      </button>
                    </div>

                    {feedback && (
                      <p
                        role={feedback.kind === "error" ? "alert" : "status"}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                          feedback.kind === "success"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                            : "border-rose-200 bg-rose-50 text-rose-900"
                        }`}
                      >
                        {feedback.text}
                      </p>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Auto-Reply & Safety */}
      {activeTab === "behavior" && (
        <form
          id={`${tabBaseId}-panel-behavior`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-behavior`}
          onSubmit={(e) => void handleSaveBehavior(e)}
          className="space-y-3.5"
        >
          {behaviorFeedback && (
            <div
              role={behaviorFeedback.kind === "error" ? "alert" : "status"}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                behaviorFeedback.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-rose-200 bg-rose-50 text-rose-900"
              }`}
            >
              {behaviorFeedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00a884]" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              )}
              <span>{behaviorFeedback.text}</span>
            </div>
          )}

          <div className="grid items-start gap-4 lg:grid-cols-12">
            {/* Left Column (5 cols): Operating Mode + Timing & Human Handover */}
            <div className="min-w-0 space-y-4 lg:col-span-5">
              {/* Compact Who Should the AI Reply To? Card */}
              <section className="saas-card space-y-3 rounded-2xl p-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Who Should the AI Reply To?
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Choose Off or Test Mode, then save. Going live has its own review.
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Reply mode"
                  className="grid grid-cols-3 gap-2"
                >
                  {(
                    [
                      {
                        id: "off",
                        title: "Off",
                        desc: "Paused. Chats still arrive.",
                        icon: PauseCircle,
                        activeBorder: "border-slate-700 bg-slate-50 ring-2 ring-slate-900/10",
                      },
                      {
                        id: "test",
                        title: "Test Mode",
                        desc: "Test phones only.",
                        icon: ShieldCheck,
                        activeBorder: "border-amber-500 bg-amber-50/70 ring-2 ring-amber-500/20",
                      },
                      {
                        id: "live",
                        title: "Live",
                        desc: "All customers.",
                        icon: Sparkles,
                        activeBorder: "border-[#00a884] bg-emerald-50/70 ring-2 ring-[#00a884]/20",
                      },
                    ] as const
                  ).map((mode) => {
                    const Icon = mode.icon;
                    const selected = operatingMode === mode.id;
                    if (mode.id === "live" && savedMode !== "live") {
                      return (
                        <Link
                          key={mode.id}
                          to="/setup"
                          search={{ step: "live" }}
                          className="flex flex-col items-start rounded-xl border border-dashed border-slate-300 bg-white p-2.5 text-left transition hover:border-[#00a884]"
                        >
                          <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          <span className="mt-2 text-xs font-bold text-slate-900">Go live…</span>
                          <span className="mt-0.5 text-[11px] leading-snug text-slate-600">
                            Opens the final review.
                          </span>
                        </Link>
                      );
                    }
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setModeChoice(mode.id === "live" ? null : mode.id)}
                        className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                          selected
                            ? mode.activeBorder
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-1.5">
                          <Icon
                            className={`h-4 w-4 ${
                              selected
                                ? mode.id === "live"
                                  ? "text-[#00a884]"
                                  : mode.id === "test"
                                    ? "text-amber-600"
                                    : "text-slate-700"
                                : "text-slate-400"
                            }`}
                            aria-hidden="true"
                          />
                          <span
                            className={`h-3.5 w-3.5 rounded-full border-2 ${
                              selected
                                ? mode.id === "live"
                                  ? "border-[#00a884] bg-[#00a884]"
                                  : mode.id === "test"
                                    ? "border-amber-500 bg-amber-500"
                                    : "border-slate-700 bg-slate-700"
                                : "border-slate-300"
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                        <span className="mt-2 text-xs font-bold text-slate-900">{mode.title}</span>
                        <span className="mt-0.5 text-[11px] leading-snug text-slate-600">
                          {mode.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {operatingMode === "live" && (
                  <div
                    role="note"
                    className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-[11px] leading-snug text-emerald-950"
                  >
                    <ShieldAlert
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#075e54]"
                      aria-hidden="true"
                    />
                    <span>
                      <strong>Live Mode:</strong> Replies directly to real WhatsApp customers using
                      your saved instructions and Business Knowledge.
                    </span>
                  </div>
                )}

                {/* Expand Test Phone Numbers ONLY when Test Mode is selected */}
                {operatingMode === "test" ? (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3">
                    <TestPhoneEditor phones={testPhones} onChange={setTestPhones} />
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Switch to Test Mode to manage your test phone list ({testPhones.length} saved)
                  </p>
                )}
              </section>

              {/* Compact Timing & Human Handover Card */}
              <section className="saas-card space-y-3 rounded-2xl p-4">
                <h2 className="text-sm font-bold text-slate-900">Timing &amp; Human Handover</h2>

                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Reply Wait Time Slider */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="settings-debounce-range"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Reply Wait Time
                      </label>
                      <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-[#075e54] tabular-nums">
                        {(debounceMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <input
                      id="settings-debounce-range"
                      type="range"
                      min={500}
                      max={10_000}
                      step={100}
                      value={debounceMs}
                      onChange={(e) => setDebounceMs(Number(e.target.value))}
                      className="h-2 w-full cursor-pointer accent-[#00a884]"
                    />
                    <div className="flex justify-between text-[10px] font-medium text-slate-400">
                      <span>0.5s</span>
                      <span>2.5s</span>
                      <span>10.0s</span>
                    </div>
                  </div>

                  {/* Quiet Hours Numeric Input */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="settings-quiet-hours"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Quiet Hours (0–168h)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="settings-quiet-hours"
                        type="number"
                        min={0}
                        max={168}
                        value={quietHours}
                        onChange={(e) => setQuietHours(Number(e.target.value))}
                        className="h-8 w-16 rounded-lg border border-slate-200 px-2 text-xs font-semibold text-slate-900 tabular-nums focus:border-[#00a884]"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[6, 12, 24, 48].map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => setQuietHours(h)}
                            className={`rounded-md px-1.5 py-1 text-[10px] font-semibold transition ${
                              quietHours === h
                                ? "bg-[#075e54] text-white"
                                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                            }`}
                          >
                            {h}h
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="settings-handover-message"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Human Handover Message
                  </label>
                  <textarea
                    id="settings-handover-message"
                    rows={2}
                    required
                    value={handoverMessage}
                    onChange={(e) => setHandoverMessage(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-[#00a884]"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5">
                  <label
                    htmlFor="settings-rag-namespace"
                    className="shrink-0 text-[11px] font-semibold text-slate-600"
                  >
                    Knowledge Category
                  </label>
                  <input
                    id="settings-rag-namespace"
                    type="text"
                    value={ragNamespace}
                    onChange={(e) => setRagNamespace(e.target.value)}
                    className="h-8 w-44 rounded-lg border border-slate-200 px-2.5 font-mono text-xs text-slate-800 focus:border-[#00a884]"
                  />
                </div>
              </section>
            </div>

            {/* Right Column (7 cols): AI Tone & Instructions + Inline Save Button */}
            <section className="saas-card min-w-0 space-y-3 rounded-2xl p-4 sm:p-5 lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">AI Tone &amp; Instructions</h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Tell the AI how to greet customers, collect details, and escalate to you.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={savingBehavior}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#00a884] px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] disabled:opacity-60"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{savingBehavior ? "Saving…" : "Save Auto-Reply Settings"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-semibold text-slate-500">Templates:</span>
                {PERSONA_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSystemPrompt(preset.prompt)}
                    className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-[#075e54] transition hover:bg-emerald-100"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-system-prompt"
                    className="text-xs font-semibold text-slate-700"
                  >
                    Instructions for Your AI Assistant
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {systemPrompt.length.toLocaleString()} chars
                  </span>
                </div>
                <textarea
                  id="settings-system-prompt"
                  rows={9}
                  required
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-[#00a884]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                <span>
                  Mode:{" "}
                  <strong className="font-semibold text-slate-700">
                    {operatingMode === "off"
                      ? "Off (Paused)"
                      : operatingMode === "test"
                        ? `Test Mode (${testPhones.length} phone${testPhones.length === 1 ? "" : "s"})`
                        : "Live"}
                  </strong>{" "}
                  · Wait {(debounceMs / 1000).toFixed(1)}s · Quiet {quietHours}h
                </span>
                <span>Changes apply immediately after saving.</span>
              </div>
            </section>
          </div>
        </form>
      )}

      {/* TAB 4: AI Setup (MCP) & Security */}
      {activeTab === "security" && (
        <div
          id={`${tabBaseId}-panel-security`}
          role="tabpanel"
          aria-labelledby={`${tabBaseId}-tab-security`}
          className="grid items-start gap-4 lg:grid-cols-2"
        >
          <McpAccessPanel hub={hub} />

          {/* Right: Admin Passcode & Production Security Card */}
          <section className="saas-card min-w-0 space-y-3.5 rounded-2xl p-4 sm:p-5">
            <div className="flex items-start gap-2.5">
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                  hub.usingDevPasscode
                    ? "bg-amber-50 text-amber-700"
                    : "bg-emerald-50 text-[#075e54]"
                }`}
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Admin Passcode &amp; Encryption Security
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${
                      hub.usingDevPasscode
                        ? "bg-amber-50 text-amber-800 ring-amber-300"
                        : "bg-emerald-50 text-[#075e54] ring-emerald-300"
                    }`}
                  >
                    {hub.usingDevPasscode ? "Local passcode in use" : "Passcode Protected"}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  All API keys saved in this dashboard are encrypted with AES-256-GCM using your
                  workspace{" "}
                  <code className="rounded bg-slate-100 px-1 py-0.5 font-mono">ADMIN_PASSCODE</code>
                  . Secrets are never sent back to the browser in plain text.
                </p>
              </div>
            </div>

            <div
              role="note"
              className={`rounded-xl border p-3.5 text-xs leading-relaxed ${
                hub.usingDevPasscode
                  ? "border-amber-200 bg-amber-50 text-amber-950"
                  : "border-slate-200 bg-slate-50 text-slate-700"
              }`}
            >
              <p className="font-semibold">About your passcode</p>
              <p className="mt-1">
                A deployed app refuses every sign-in until{" "}
                <code className="rounded bg-black/5 px-1 py-0.5 font-mono">ADMIN_PASSCODE</code> is
                set in Cloudflare. The shared local passcode works only on your own computer. If you
                change the passcode, paste your saved keys again, because it also encrypts them.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
