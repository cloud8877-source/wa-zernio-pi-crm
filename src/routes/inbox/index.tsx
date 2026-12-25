import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Building2,
  ChevronRight,
  FlaskConical,
  MessageSquare,
  PauseCircle,
  Search,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  type EnrichedConversationRow,
  getDashboardOverviewFn,
} from "../../server/functions/app";

type StatusFilter = "all" | "open" | "pending_human" | "resolved";

const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "pending_human", label: "Needs a Person" },
  { value: "resolved", label: "Resolved" },
];

const AVATAR_TONES = [
  "bg-emerald-100 text-emerald-800",
  "bg-sky-100 text-sky-800",
  "bg-violet-100 text-violet-800",
  "bg-amber-100 text-amber-800",
  "bg-rose-100 text-rose-800",
  "bg-teal-100 text-teal-800",
] as const;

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

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const Route = createFileRoute("/inbox/")({
  loader: async ({ context }) => {
    if (!context.authenticated) {
      return {
        conversations: [] as EnrichedConversationRow[],
        globalPaused: false,
      };
    }
    try {
      const overview = await getDashboardOverviewFn();
      return {
        conversations: overview.conversations,
        globalPaused: overview.globalPaused,
      };
    } catch {
      return {
        conversations: [] as EnrichedConversationRow[],
        globalPaused: false,
      };
    }
  },
  component: InboxPage,
});

function InboxPage() {
  const { conversations, globalPaused } = Route.useLoaderData();
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(
    () => ({
      all: conversations.length,
      open: conversations.filter((c) => c.status === "open").length,
      pending_human: conversations.filter((c) => c.status === "pending_human").length,
      resolved: conversations.filter((c) => c.status === "resolved").length,
    }),
    [conversations],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (filter !== "all" && conv.status !== filter) return false;
      if (!q) return true;
      const displayName = getCustomerDisplayName(conv).toLowerCase();
      return (
        displayName.includes(q) ||
        (conv.contactPhone ?? "").toLowerCase().includes(q) ||
        (conv.contactCompany ?? "").toLowerCase().includes(q) ||
        (conv.lastMessagePreview ?? "").toLowerCase().includes(q) ||
        conv.id.toLowerCase().includes(q)
      );
    });
  }, [conversations, filter, query]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-3.5 px-4 py-3.5 sm:px-5 lg:px-6">
      {globalPaused && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 sm:text-sm"
        >
          <div className="flex items-center gap-2">
            <PauseCircle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <span>
              <strong>AI auto-replies are paused.</strong> New customer messages still appear here
              so your team can reply manually.
            </span>
          </div>
          <Link
            to={"/settings" as never}
            className="text-xs font-semibold text-amber-900 underline hover:text-amber-700"
          >
            Manage in Settings
          </Link>
        </div>
      )}

      {/* Single-row toolbar: Filters + stats + search + CTA */}
      <search className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Filter chats by status" className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((item) => {
            const active = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.value)}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#075e54] text-white shadow-2xs"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200/80"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums ${
                    active ? "bg-white/20 text-white" : "bg-white text-slate-600"
                  }`}
                >
                  {counts[item.value]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:w-72 sm:flex-none">
            <label htmlFor="inbox-search" className="visually-hidden">
              Search chats
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="inbox-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, phone, or message…"
              className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884] focus:bg-white sm:text-sm"
            />
          </div>

          <Link
            to="/playground"
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-[#075e54] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#054a42]"
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Try Test Replies</span>
          </Link>
        </div>
      </search>

      {/* Dense conversation list or empty state */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center shadow-2xs">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-[#075e54]">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {conversations.length === 0
              ? "No WhatsApp chats yet"
              : "No chats match this filter"}
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-slate-600">
            {conversations.length === 0
              ? "As soon as a customer messages your connected WhatsApp number, their chat will show up right here. Try Test Replies to preview how your AI responds."
              : "Try choosing another status filter or clearing your search box."}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2.5">
            {conversations.length === 0 ? (
              <Link
                to="/playground"
                className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-[#075e54] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#054a42]"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open Test Replies</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilter("all");
                  setQuery("");
                }}
                className="inline-flex min-h-9 items-center rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
          <ul className="divide-y divide-slate-100">
            {filtered.map((conv) => {
              const displayName = getCustomerDisplayName(conv);
              const formattedPhone = formatPhone(conv.contactPhone);
              const avatarTone = getAvatarTone(displayName + conv.id);

              return (
                <li key={conv.id}>
                  <Link
                    to="/inbox/$conversationId"
                    params={{ conversationId: conv.id }}
                    className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-slate-50/80"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarTone}`}
                    >
                      {getInitials(displayName)}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-slate-950 group-hover:text-[#075e54]">
                          {displayName}
                        </span>

                        {conv.contactCompany && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                            <Building2 className="h-3 w-3 text-slate-400" aria-hidden="true" />
                            {conv.contactCompany}
                          </span>
                        )}

                        {conv.unreadCount > 0 && (
                          <span
                            aria-label={`${conv.unreadCount} unread messages`}
                            className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[10px] font-bold text-white tabular-nums"
                          >
                            {conv.unreadCount}
                          </span>
                        )}

                        {conv.aiPaused ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-inset ring-slate-300">
                            <PauseCircle className="h-3 w-3 text-slate-500" aria-hidden="true" />
                            <span>AI Paused</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-600/20">
                            <Sparkles className="h-3 w-3 text-[#00a884]" aria-hidden="true" />
                            <span>AI Active</span>
                          </span>
                        )}

                        {conv.status === "pending_human" && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-inset ring-amber-300">
                            <UserCheck className="h-3 w-3 text-amber-600" aria-hidden="true" />
                            <span>Needs a Person</span>
                          </span>
                        )}

                        {conv.windowExpiringFlag && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-inset ring-rose-300">
                            <AlertTriangle className="h-3 w-3 text-rose-600" aria-hidden="true" />
                            <span>24h Expiring</span>
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
                        <p className="min-w-0 flex-1 truncate text-slate-600">
                          {conv.lastMessagePreview || "No message preview yet"}
                        </p>
                        {conv.contactName && formattedPhone && (
                          <span className="hidden shrink-0 font-mono text-[11px] text-slate-400 md:inline">
                            {formattedPhone}
                          </span>
                        )}
                        <span className="hidden shrink-0 font-mono text-[11px] text-slate-400 lg:inline">
                          {conv.activeModel}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="text-xs font-medium text-slate-500 tabular-nums">
                        {formatTimestamp(conv.updatedAt)}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-[#00a884]"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
