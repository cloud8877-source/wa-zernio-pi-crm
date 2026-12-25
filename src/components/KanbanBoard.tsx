import { useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, MessageSquare, Plus, User } from "lucide-react";
import type { ContactRow, DealRow, DealStage } from "../server/functions/app";

export const DEAL_STAGES: ReadonlyArray<{
  key: DealStage;
  label: string;
  accentClass: string;
  dotClass: string;
  badgeClass: string;
}> = [
  {
    key: "new",
    label: "New",
    accentClass: "border-t-slate-400",
    dotClass: "bg-slate-400",
    badgeClass: "bg-slate-100 text-slate-700",
  },
  {
    key: "qualified",
    label: "Qualified",
    accentClass: "border-t-sky-500",
    dotClass: "bg-sky-500",
    badgeClass: "bg-sky-50 text-sky-800",
  },
  {
    key: "proposal",
    label: "Proposal",
    accentClass: "border-t-amber-500",
    dotClass: "bg-amber-500",
    badgeClass: "bg-amber-50 text-amber-800",
  },
  {
    key: "won",
    label: "Won",
    accentClass: "border-t-[#00a884]",
    dotClass: "bg-[#00a884]",
    badgeClass: "bg-emerald-50 text-emerald-800",
  },
  {
    key: "lost",
    label: "Lost",
    accentClass: "border-t-rose-400",
    dotClass: "bg-rose-400",
    badgeClass: "bg-rose-50 text-rose-700",
  },
] as const;

export function formatDealMyr(valueMinor: number, currency = "MYR"): string {
  return new Intl.NumberFormat("en-MY", {
    style: "currency",
    currency,
    maximumFractionDigits: valueMinor % 100 === 0 ? 0 : 2,
  }).format(valueMinor / 100);
}

export interface KanbanBoardProps {
  deals: DealRow[];
  contactsById?: Record<string, ContactRow>;
  onMoveStage: (dealId: string, stage: DealStage) => Promise<void> | void;
  pendingDealId?: string | null;
  onAddDealInStage?: (stage: DealStage) => void;
}

export function KanbanBoard({
  deals,
  contactsById,
  onMoveStage,
  pendingDealId = null,
  onAddDealInStage,
}: KanbanBoardProps) {
  const [localPendingIds, setLocalPendingIds] = useState<Record<string, boolean>>({});

  async function triggerMove(dealId: string, nextStage: DealStage) {
    setLocalPendingIds((prev) => ({ ...prev, [dealId]: true }));
    try {
      await onMoveStage(dealId, nextStage);
    } finally {
      setLocalPendingIds((prev) => {
        const next = { ...prev };
        delete next[dealId];
        return next;
      });
    }
  }

  return (
    <div
      role="region"
      aria-label="Deals Kanban board"
      tabIndex={0}
      className="overflow-x-auto pb-4"
    >
      <div className="grid min-w-[66rem] grid-cols-5 gap-3 xl:min-w-0">
        {DEAL_STAGES.map((stage, stageIndex) => {
          const columnDeals = deals.filter((deal) => deal.stage === stage.key);
          const subtotalMinor = columnDeals.reduce((sum, deal) => sum + deal.valueMinor, 0);
          const prevStage = stageIndex > 0 ? DEAL_STAGES[stageIndex - 1] : null;
          const nextStage =
            stageIndex < DEAL_STAGES.length - 1 ? DEAL_STAGES[stageIndex + 1] : null;

          return (
            <section
              key={stage.key}
              aria-labelledby={`kanban-col-${stage.key}`}
              className={`flex min-w-0 min-h-[26rem] flex-col rounded-2xl border border-slate-200/80 border-t-4 bg-slate-50/70 shadow-xs ${stage.accentClass}`}
            >
              {/* Column header */}
              <div className="flex items-start justify-between gap-2 border-b border-slate-200/70 bg-white/80 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${stage.dotClass}`}
                      aria-hidden="true"
                    />
                    <h2
                      id={`kanban-col-${stage.key}`}
                      className="whitespace-nowrap text-sm font-semibold text-slate-900"
                    >
                      {stage.label}
                    </h2>
                    <span
                      className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${stage.badgeClass}`}
                    >
                      {columnDeals.length}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-nowrap text-xs font-medium text-slate-500 tabular-nums">
                    {formatDealMyr(subtotalMinor, "MYR")}
                  </p>
                </div>

                {onAddDealInStage && (
                  <button
                    type="button"
                    onClick={() => onAddDealInStage(stage.key)}
                    aria-label={`Add deal to ${stage.label}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-[#00a884] hover:text-[#075e54]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Cards */}
              <div className="flex flex-1 flex-col gap-2.5 p-2.5">
                {columnDeals.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white/40 px-3 py-8 text-center">
                    <p className="text-xs text-slate-400">No deals in {stage.label}</p>
                  </div>
                ) : (
                  columnDeals.map((deal) => {
                    const contact = contactsById?.[deal.contactId];
                    const isBusy =
                      pendingDealId === deal.id || Boolean(localPendingIds[deal.id]);

                    return (
                      <article
                        key={deal.id}
                        aria-busy={isBusy}
                        className={`rounded-xl border border-slate-200/90 bg-white p-3 shadow-xs transition ${
                          isBusy ? "opacity-65 ring-2 ring-[#00a884]/30" : "hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold leading-snug text-slate-900">
                            {deal.title}
                          </h3>
                          {isBusy && (
                            <Loader2
                              className="h-3.5 w-3.5 shrink-0 animate-spin text-[#00a884]"
                              aria-label="Updating deal stage"
                            />
                          )}
                        </div>

                        <p className="mt-1.5 text-base font-bold text-[#075e54] tabular-nums">
                          {formatDealMyr(deal.valueMinor, deal.currency || "MYR")}
                        </p>

                        {contact && (
                          <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-600">
                            <User className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                            <span className="truncate font-medium">
                              {contact.displayName || contact.waPhone}
                            </span>
                          </div>
                        )}

                        {deal.notes && (
                          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500">
                            {deal.notes}
                          </p>
                        )}

                        {deal.conversationId && (
                          <div className="mt-2.5">
                            <a
                              href={`/inbox/${encodeURIComponent(deal.conversationId)}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-[#075e54] transition hover:bg-emerald-100"
                            >
                              <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">Open chat</span>
                            </a>
                          </div>
                        )}

                        {/* Accessible stage controls — full-width select so stage names never clip */}
                        <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                          <label htmlFor={`stage-select-${deal.id}`} className="visually-hidden">
                            Stage for {deal.title}
                          </label>
                          <select
                            id={`stage-select-${deal.id}`}
                            value={deal.stage}
                            disabled={isBusy}
                            onChange={(e) => void triggerMove(deal.id, e.target.value as DealStage)}
                            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-800 transition hover:border-slate-300 focus:border-[#00a884] focus:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {DEAL_STAGES.map((option) => (
                              <option key={option.key} value={option.key}>
                                {option.label}
                              </option>
                            ))}
                          </select>

                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              disabled={!prevStage || isBusy}
                              onClick={() => prevStage && void triggerMove(deal.id, prevStage.key)}
                              aria-label={
                                prevStage
                                  ? `Move "${deal.title}" to ${prevStage.label}`
                                  : `"${deal.title}" is in the first stage`
                              }
                              title={prevStage ? `Move to ${prevStage.label}` : "First stage"}
                              className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <ArrowLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">{prevStage ? prevStage.label : "Start"}</span>
                            </button>

                            <button
                              type="button"
                              disabled={!nextStage || isBusy}
                              onClick={() => nextStage && void triggerMove(deal.id, nextStage.key)}
                              aria-label={
                                nextStage
                                  ? `Move "${deal.title}" to ${nextStage.label}`
                                  : `"${deal.title}" is in the last stage`
                              }
                              title={nextStage ? `Move to ${nextStage.label}` : "Last stage"}
                              className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <span className="truncate">{nextStage ? nextStage.label : "End"}</span>
                              <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
