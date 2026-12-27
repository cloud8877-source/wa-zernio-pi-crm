import { AlertTriangle, CheckCircle2, FlaskConical } from "lucide-react";
import type { PreviewSource } from "../lib/preview-source";

/** Sits beside a preview bubble and says who wrote the answer. */
export function PreviewSourceBadge({ source }: { source: PreviewSource }) {
  const failed = source.kind === "provider_failed" || source.kind === "unanswered";
  const Icon = source.isRealAnswer ? CheckCircle2 : failed ? AlertTriangle : FlaskConical;
  const tone = source.isRealAnswer
    ? "border-emerald-300 bg-emerald-50 text-[#075e54]"
    : failed
      ? "border-rose-300 bg-rose-50 text-rose-900"
      : "border-amber-300 bg-amber-50 text-amber-950";
  return (
    <div className={`max-w-[85%] rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${tone}`}>
      <p className="flex items-center gap-1.5 font-semibold">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {source.label}
      </p>
      <p className="mt-0.5 break-words">{source.detail}</p>
    </div>
  );
}
