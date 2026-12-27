import { AlertTriangle, CheckCircle2, ChevronDown, Info } from "lucide-react";
import { type ReactNode, useState } from "react";

export const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#075e54] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-50";
export const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
// 16px text on phones stops iOS from zooming into the field.
export const FIELD =
  "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 placeholder:text-slate-400 focus:border-[#00a884] sm:text-sm";
export const LABEL = "block text-sm font-semibold text-slate-800";
export const HINT = "text-xs leading-relaxed text-slate-600";
export const TEXT_LINK = "font-semibold text-[#075e54] underline underline-offset-2 hover:text-[#00a884]";

export type NoticeTone = "success" | "info" | "warn" | "error";

const NOTICE_TONES: Record<NoticeTone, string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-950",
  info: "border-slate-200 bg-slate-50 text-slate-800",
  warn: "border-amber-300 bg-amber-50 text-amber-950",
  error: "border-rose-200 bg-rose-50 text-rose-950",
};

export function Notice({
  tone,
  title,
  children,
}: {
  tone: NoticeTone;
  title?: string;
  children?: ReactNode;
}) {
  const Icon = tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertTriangle;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-relaxed ${NOTICE_TONES[tone]}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {title && <p className="font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function StepHeader({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h1 className="text-xl font-bold tracking-tight text-slate-950">{title}</h1>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-xl border border-slate-200 bg-white">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-semibold text-slate-800 marker:content-none [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown
          className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-2 border-t border-slate-100 px-3.5 py-3 text-sm leading-relaxed text-slate-700">
        {children}
      </div>
    </details>
  );
}

/** Label and value rows for what has been saved, verified and received. */
export function FactList({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: string; ok: boolean }>;
}) {
  return (
    <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
      {items.map((item) => (
        <div
          key={item.label}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3.5 py-2.5 text-sm"
        >
          <dt className="text-slate-600">{item.label}</dt>
          <dd
            className={`flex min-w-0 items-center gap-1.5 font-semibold break-words ${
              item.ok ? "text-slate-900" : "text-slate-500"
            }`}
          >
            {item.ok && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00a884]" aria-hidden="true" />
            )}
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>, fallbackMessage: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : fallbackMessage);
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}
