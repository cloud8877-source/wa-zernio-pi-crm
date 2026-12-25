import { createFileRoute, Link, type ErrorComponentProps } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Building2,
  CheckCircle2,
  Circle,
  Clock,
  FlaskConical,
  MessageSquare,
  PauseCircle,
  Sparkles,
  UserCheck,
  Wallet,
  Wand2,
} from "lucide-react";
import {
  getDashboardOverviewFn,
  type ConversationRow,
  type DashboardOverview,
  type EnrichedConversationRow,
} from "../server/functions/app";

export const Route = createFileRoute("/")({
  loader: async ({
    context,
  }): Promise<{ data: DashboardOverview; loadedAt: number } | null> => {
    if (!context.authenticated) return null;
    const data = await getDashboardOverviewFn();
    return { data, loadedAt: Date.now() };
  },
  errorComponent: OverviewError,
  component: OverviewPage,
});

const AVATAR_TONES = [
  "bg-emerald-100 text-emerald-800",
  "bg-sky-100 text-sky-800",
  "bg-violet-100 text-violet-800",
  "bg-amber-100 text-amber-800",
  "bg-rose-100 text-rose-800",
  "bg-teal-100 text-teal-800",
] as const;

function formatMyr(valueMinor: number, currency = "MYR"): string {
  return new Intl.NumberFormat("en-MY", {
    style: "currency",
    currency,
    maximumFractionDigits: valueMinor % 100 === 0 ? 0 : 2,
  }).format(valueMinor / 100);
}

function formatPhone(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const cleaned = raw.trim();
  if (cleaned.startsWith("+")) return cleaned;
  const digits = cleaned.replace(/\D/g, "");
  return digits ? `+${digits}` : null;
}

function getCustomerDisplayName(conv: EnrichedConversationRow): string {
  if (conv.contactName?.trim()) return conv.contactName.trim();
  const formattedPhone = formatPhone(conv.contactPhone);
  if (formattedPhone) return formattedPhone;
  return "WhatsApp Customer";
}

function getInitials(label: string): string {
  const words = label
    .replace(/^\+/, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "WA";
  if (words.length === 1) {
    const clean = words[0].replace(/[^A-Za-z0-9]/g, "");
    return (clean.slice(0, 2) || "WA").toUpperCase();
  }
  return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
}

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function formatRelativeTime(timestamp: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat("en-MY", {
    month: "short",
    day: "numeric",
  }).format(new Date(timestamp));
}

function OverviewError({ error }: ErrorComponentProps) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string" && error.trim()
        ? error
        : "Check your database setup and admin passcode session.";
  return (
    <div className="mx-auto max-w-4xl p-6 lg:p-8">
      <div
        role="alert"
        className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900 shadow-xs"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
          <div>
            <h1 className="text-lg font-semibold">Unable to load dashboard overview</h1>
            <p className="mt-1 text-sm text-rose-700">{message}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <a
                href="/"
                className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-rose-800"
              >
                Retry
              </a>
              <Link
                to="/settings"
                className="inline-flex items-center gap-2 rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-sm font-medium text-rose-800 transition hover:bg-rose-50"
              >
                Open Settings
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: ConversationRow["status"] }) {
  if (status === "pending_human") {
    return (
      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
        Needs a person
      </span>
    );
  }
  if (status === "resolved") {
    return (
      <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
        Resolved
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
      Open
    </span>
  );
}

function OverviewPage() {
  const loaderData = Route.useLoaderData();
  if (!loaderData) return null;
  const { data, loadedAt } = loaderData;
  const { conversations, contactsCount, deals, kbDocuments, profile, globalPaused, setup } = data;

  const openConversations = conversations.filter((c) => c.status === "open").length;
  const pendingHuman = conversations.filter((c) => c.status === "pending_human").length;
  const expiringSoon = conversations.filter((c) => c.windowExpiringFlag).length;
  const activePipelineMinor = deals
    .filter((d) => d.stage !== "lost")
    .reduce((sum, d) => sum + d.valueMinor, 0);
  const wonMinor = deals
    .filter((d) => d.stage === "won")
    .reduce((sum, d) => sum + d.valueMinor, 0);
  const readyDocs = kbDocuments.filter((d) => d.status === "ready").length;
  const queuedDocs = kbDocuments.filter((d) => d.status === "queued").length;

  const recentConversations = [...conversations]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 8);

  const setupIncomplete = setup.stepsCompleted < setup.totalSteps;
  const progressPct = Math.round((setup.stepsCompleted / Math.max(1, setup.totalSteps)) * 100);

  const setupSteps = [
    { label: "Zernio Key", done: setup.zernioReady },
    { label: "WhatsApp Number", done: setup.whatsappConnected },
    { label: "Webhook", done: setup.webhookReady },
    { label: "AI Engine", done: setup.aiReady },
    { label: "Business Knowledge", done: setup.kbReady },
  ];

  const effectiveMode: "off" | "test" | "live" = globalPaused ? "off" : setup.operatingMode;
  const modeMeta =
    effectiveMode === "live"
      ? {
          label: "Live",
          desc: "Replying to real customers automatically",
          badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
          dotClass: "bg-[#00a884]",
        }
      : effectiveMode === "test"
        ? {
            label: "Test",
            desc: "Replying only to your saved test numbers",
            badgeClass: "border-sky-200 bg-sky-50 text-sky-800",
            dotClass: "bg-sky-500",
          }
        : {
            label: "Off",
            desc: "Auto-replies are paused right now",
            badgeClass: "border-slate-200 bg-slate-100 text-slate-700",
            dotClass: "bg-slate-400",
          };

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-3.5 sm:px-5 lg:px-6">
      {/* Slim 1-row summary bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-[#075e54]">
            <Sparkles className="h-3 w-3 text-[#00a884]" aria-hidden="true" />
            WhatsApp AI Concierge
          </span>
          <p className="text-sm text-slate-600">
            <span className="font-semibold text-slate-900 tabular-nums">
              {contactsCount.toLocaleString()}
            </span>{" "}
            contacts ·{" "}
            <span className="font-semibold text-slate-900 tabular-nums">
              {conversations.length}
            </span>{" "}
            chat{conversations.length === 1 ? "" : "s"} ·{" "}
            <span className="font-semibold text-slate-900 tabular-nums">{deals.length}</span> deal
            {deals.length === 1 ? "" : "s"}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <a
            href="/playground"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54]"
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            Try Test Replies
          </a>
          <Link
            to="/settings"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-xs transition hover:border-slate-300 hover:bg-slate-50"
          >
            Settings
          </Link>
        </div>
      </div>

      {/* Slim Setup Readiness Banner */}
      {setupIncomplete && (
        <section
          aria-labelledby="setup-readiness-heading"
          className="rounded-2xl border border-emerald-200/90 bg-gradient-to-r from-emerald-50 via-white to-sky-50/70 px-4 py-3 shadow-xs"
        >
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex shrink-0 items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#075e54] text-white shadow-xs">
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="leading-tight">
                  <h2
                    id="setup-readiness-heading"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Setup Readiness
                  </h2>
                  <p className="text-[11px] font-medium text-[#075e54] tabular-nums">
                    {setup.stepsCompleted}/{setup.totalSteps} done ({progressPct}%)
                  </p>
                </div>
              </div>

              <div
                role="progressbar"
                aria-label="Setup progress"
                aria-valuemin={0}
                aria-valuemax={setup.totalSteps}
                aria-valuenow={setup.stepsCompleted}
                className="h-2 w-28 shrink-0 overflow-hidden rounded-full bg-emerald-100"
              >
                <div
                  className="h-full rounded-full bg-[#00a884] transition-all"
                  style={{ width: `${Math.max(4, progressPct)}%` }}
                />
              </div>

              <ul className="flex flex-wrap items-center gap-1.5" aria-label="Setup checklist">
                {setupSteps.map((step) => (
                  <li
                    key={step.label}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      step.done
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {step.done ? (
                      <CheckCircle2
                        className="h-3 w-3 text-[#00a884]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle className="h-2.5 w-2.5 text-slate-300" aria-hidden="true" />
                    )}
                    <span>{step.label}</span>
                  </li>
                ))}
              </ul>
            </div>

            <a
              href="/setup"
              className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#075e54] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#054a42]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#7ef2d4]" aria-hidden="true" />
              Open Quick Setup (AI)
            </a>
          </div>
        </section>
      )}

      {/* Emergency Pause Banner */}
      {globalPaused && (
        <div
          role="alert"
          className="flex flex-col gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-rose-950 shadow-xs sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2.5">
            <PauseCircle className="h-4.5 w-4.5 shrink-0 text-rose-600" aria-hidden="true" />
            <p className="text-xs sm:text-sm">
              <strong className="font-semibold">Auto-replies are paused for everyone.</strong>{" "}
              <span className="text-rose-800">
                New messages still appear in Chats and Test Replies stays available.
              </span>
            </p>
          </div>
          <Link
            to="/settings"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-800"
          >
            Resume in Settings
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Single-row 6-column KPI Strip */}
      <section
        aria-label="Key metrics"
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
      >
        <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Open Chats
            </span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#00a884]">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {openConversations}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {conversations.length} total chat{conversations.length === 1 ? "" : "s"}
          </p>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Needs a Person
            </span>
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                pendingHuman > 0
                  ? "bg-amber-50 text-amber-600"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {pendingHuman}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {pendingHuman > 0 ? "Waiting for handover" : "No pending handovers"}
          </p>
        </div>

        <div
          className={`min-w-0 rounded-2xl border p-3.5 shadow-xs ${
            expiringSoon > 0
              ? "border-amber-200 bg-amber-50/40"
              : "border-slate-200/80 bg-white"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              24h Alerts
            </span>
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                expiringSoon > 0
                  ? "bg-amber-100 text-amber-700"
                  : "bg-sky-50 text-sky-600"
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {expiringSoon}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-600">
            {expiringSoon > 0 ? "Reply window expiring" : "All windows healthy"}
          </p>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Pipeline (MYR)
            </span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#075e54]">
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 truncate text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {formatMyr(activePipelineMinor, "MYR")}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500 tabular-nums">
            Won: {formatMyr(wonMinor, "MYR")} ({deals.filter((d) => d.stage === "won").length})
          </p>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Knowledge
            </span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {readyDocs}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {kbDocuments.length} saved · {queuedDocs} queued
          </p>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              AI Mode
            </span>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-700">
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold ${modeMeta.badgeClass}`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${modeMeta.dotClass}`}
                aria-hidden="true"
              />
              {modeMeta.label}
            </span>
          </div>
          <p
            className="mt-1 truncate font-mono text-[11px] text-slate-500"
            title={`${profile.primaryProvider}/${profile.primaryModel}`}
          >
            {profile.primaryModel}
          </p>
        </div>
      </section>

      {/* Main Content Split: Recent WhatsApp Chats + Quick Actions */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <section
          aria-labelledby="recent-chats-heading"
          className="min-w-0 rounded-2xl border border-slate-200/80 bg-white shadow-xs lg:col-span-8"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="flex items-baseline gap-2">
              <h2
                id="recent-chats-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Recent WhatsApp Chats
              </h2>
              <span className="text-xs text-slate-500">Latest conversations</span>
            </div>
            <a
              href="/inbox"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#075e54] transition hover:text-[#00a884]"
            >
              View all chats
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>

          {recentConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-2.5 text-sm font-medium text-slate-900">No chats yet</p>
              <p className="mt-1 max-w-sm text-xs text-slate-500">
                Once your WhatsApp number is connected, incoming customer messages will show up
                here. In the meantime, practice in Test Replies!
              </p>
              <a
                href="/playground"
                className="mt-3.5 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-[#075e54] transition hover:bg-emerald-100"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                Try Test Replies
              </a>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentConversations.map((conv) => {
                const displayName = getCustomerDisplayName(conv);
                const formattedPhone = formatPhone(conv.contactPhone);
                const avatarTone = getAvatarTone(displayName + conv.id);

                return (
                  <li key={conv.id}>
                    <a
                      href={`/inbox/${encodeURIComponent(conv.id)}`}
                      className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-slate-50/80"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarTone}`}
                      >
                        {getInitials(displayName)}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-slate-900">
                            {displayName}
                          </span>
                          {conv.contactCompany && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              <Building2 className="h-3 w-3 text-slate-400" aria-hidden="true" />
                              {conv.contactCompany}
                            </span>
                          )}
                          <StatusBadge status={conv.status} />
                          {conv.aiPaused && (
                            <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                              AI paused
                            </span>
                          )}
                          {conv.windowExpiringFlag && (
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                              24h expiring
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2">
                          <p className="min-w-0 flex-1 truncate text-xs text-slate-600">
                            {conv.lastMessagePreview || "No message preview yet"}
                          </p>
                          {conv.contactName && formattedPhone && (
                            <span className="hidden shrink-0 font-mono text-[11px] text-slate-400 sm:inline">
                              {formattedPhone}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {conv.unreadCount > 0 && (
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[11px] font-semibold text-white tabular-nums">
                            {conv.unreadCount}
                          </span>
                        )}
                        <span className="hidden text-xs text-slate-400 tabular-nums sm:inline">
                          {formatRelativeTime(conv.updatedAt, loadedAt)}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
                      </div>
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Compact Quick Actions */}
        <section
          aria-labelledby="quick-actions-heading"
          className="min-w-0 space-y-2.5 lg:col-span-4"
        >
          <h2 id="quick-actions-heading" className="px-0.5 text-sm font-semibold text-slate-900">
            Quick Actions
          </h2>

          <a
            href="/setup"
            className="group flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs transition hover:border-[#00a884]/50 hover:shadow-sm"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700">
              <Wand2 className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Let AI Set Up via MCP
                </h3>
                <ArrowRight
                  className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#00a884]"
                  aria-hidden="true"
                />
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Copy one setup prompt into Claude or ChatGPT to connect your number, webhook, and
                FAQ in minutes.
              </p>
            </div>
          </a>

          <Link
            to="/kb"
            className="group flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs transition hover:border-[#00a884]/50 hover:shadow-sm"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
              <BookOpen className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Add Business Knowledge</h3>
                <ArrowRight
                  className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#00a884]"
                  aria-hidden="true"
                />
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Use starter templates or paste your prices, hours, and refund rules so the AI gives
                accurate answers.
              </p>
            </div>
          </Link>

          <a
            href="/playground"
            className="group flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs transition hover:border-[#00a884]/50 hover:shadow-sm"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#d9fdd3] text-[#075e54]">
              <FlaskConical className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Try Test Replies</h3>
                <ArrowRight
                  className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#00a884]"
                  aria-hidden="true"
                />
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                Chat with your AI in a safe WhatsApp phone preview before replying to real
                customers.
              </p>
            </div>
          </a>
        </section>
      </div>
    </div>
  );
}
