import type { StatusTone } from "../lib/reply-status";

const TONES: Record<StatusTone, { badge: string; dot: string }> = {
  off: { badge: "bg-slate-100 text-slate-700 ring-slate-300", dot: "bg-slate-400" },
  test: { badge: "bg-sky-50 text-sky-800 ring-sky-300", dot: "bg-sky-500" },
  live: { badge: "bg-emerald-50 text-[#075e54] ring-emerald-300", dot: "bg-[#00a884]" },
  warn: { badge: "bg-amber-50 text-amber-900 ring-amber-300", dot: "bg-amber-500" },
};

export function ReplyStatusBadge({
  status,
  prefix,
}: {
  status: { tone: StatusTone; label: string; detail: string };
  prefix?: string;
}) {
  const tone = TONES[status.tone];
  return (
    <span
      title={status.detail}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tone.badge}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
      <span>
        {prefix}
        {status.label}
      </span>
    </span>
  );
}
