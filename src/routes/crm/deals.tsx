import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
  Briefcase,
  CheckCircle2,
  Plus,
  Trophy,
  Wallet,
  X,
} from "lucide-react";
import {
  createDealFn,
  listContactsAndDealsFn,
  updateDealStageFn,
  type ContactRow,
  type DealRow,
  type DealStage,
} from "../../server/functions/app";
import { DEAL_STAGES, formatDealMyr, KanbanBoard } from "../../components/KanbanBoard";

export const Route = createFileRoute("/crm/deals")({
  loader: async ({ context }) => {
    if (!context.authenticated) return null;
    return listContactsAndDealsFn();
  },
  component: DealsPage,
});

function DealsPage() {
  const loaderData = Route.useLoaderData();
  if (!loaderData) return null;
  return <DealsContent {...loaderData} />;
}

function DealsContent({
  contacts,
  deals: loaderDeals,
}: {
  contacts: ContactRow[];
  deals: DealRow[];
}) {
  const router = useRouter();

  const [optimisticDeals, setOptimisticDeals] = useState<DealRow[]>(loaderDeals);
  const [pendingDealId, setPendingDealId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // New Deal modal
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [contactId, setContactId] = useState(contacts[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [stage, setStage] = useState<DealStage>("new");
  const [valueMyr, setValueMyr] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setOptimisticDeals(loaderDeals);
  }, [loaderDeals]);

  useEffect(() => {
    if (!contactId && contacts[0]?.id) {
      setContactId(contacts[0].id);
    }
  }, [contactId, contacts]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (dialogOpen && !dialog.open) dialog.showModal();
    if (!dialogOpen && dialog.open) dialog.close();
  }, [dialogOpen]);

  const contactsById = useMemo(() => {
    const map: Record<string, ContactRow> = {};
    for (const contact of contacts) map[contact.id] = contact;
    return map;
  }, [contacts]);

  const pipelineStats = useMemo(() => {
    const activeDeals = optimisticDeals.filter(
      (d) => d.stage === "new" || d.stage === "qualified" || d.stage === "proposal",
    );
    const wonDeals = optimisticDeals.filter((d) => d.stage === "won");
    const totalPipelineMinor = optimisticDeals
      .filter((d) => d.stage !== "lost")
      .reduce((sum, d) => sum + d.valueMinor, 0);
    const wonMinor = wonDeals.reduce((sum, d) => sum + d.valueMinor, 0);
    return {
      totalPipelineMinor,
      activeCount: activeDeals.length,
      wonMinor,
      wonCount: wonDeals.length,
    };
  }, [optimisticDeals]);

  function openNewDealDialog(defaultStage: DealStage = "new") {
    setStage(defaultStage);
    setTitle("");
    setValueMyr("");
    setNotes("");
    setFormError(null);
    if (!contactId && contacts[0]?.id) setContactId(contacts[0].id);
    setDialogOpen(true);
  }

  async function handleMoveStage(dealId: string, nextStage: DealStage) {
    const previous = optimisticDeals;
    const target = optimisticDeals.find((d) => d.id === dealId);
    if (!target || target.stage === nextStage) return;

    setPendingDealId(dealId);
    setBanner(null);
    setOptimisticDeals((curr) =>
      curr.map((deal) =>
        deal.id === dealId ? { ...deal, stage: nextStage, updatedAt: Date.now() } : deal,
      ),
    );

    try {
      await updateDealStageFn({ data: { dealId, stage: nextStage } });
      await router.invalidate();
    } catch (err) {
      setOptimisticDeals(previous);
      setBanner({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to move deal stage.",
      });
    } finally {
      setPendingDealId(null);
    }
  }

  async function handleCreateDeal(e: FormEvent) {
    e.preventDefault();
    if (!contactId) {
      setFormError("Please select a contact first.");
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError("Deal title is required.");
      return;
    }
    const parsedMyr = Number(valueMyr || "0");
    if (!Number.isFinite(parsedMyr) || parsedMyr < 0) {
      setFormError("Enter a valid non-negative MYR value.");
      return;
    }

    setCreating(true);
    setFormError(null);
    try {
      await createDealFn({
        data: {
          contactId,
          title: cleanTitle,
          stage,
          valueMinor: Math.round(parsedMyr * 100),
          currency: "MYR",
          notes: notes.trim() || undefined,
        },
      });
      setDialogOpen(false);
      setBanner({ kind: "success", text: `Created deal "${cleanTitle}".` });
      await router.invalidate();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create deal.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-3.5 px-4 py-3.5 sm:px-5 lg:px-6">
      {/* Compact Single-Row Toolbar: KPI Pills + CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#075e54] tabular-nums">
            <Wallet className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
            <span>Pipeline: {formatDealMyr(pipelineStats.totalPipelineMinor, "MYR")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 tabular-nums">
            <Briefcase className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
            <span>{pipelineStats.activeCount} Active</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-[#d9fdd3]/70 px-2.5 py-1 text-xs font-semibold text-[#075e54] tabular-nums">
            <Trophy className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
            <span>
              Won: {formatDealMyr(pipelineStats.wonMinor, "MYR")} ({pipelineStats.wonCount})
            </span>
          </span>
          <span className="hidden text-xs text-slate-500 xl:inline">
            5-stage WhatsApp leads pipeline
          </span>
        </div>

        <button
          type="button"
          onClick={() => openNewDealDialog("new")}
          className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00a884]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New Lead
        </button>
      </div>

      {banner && (
        <div
          role={banner.kind === "error" ? "alert" : "status"}
          aria-live="polite"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs sm:text-sm ${
            banner.kind === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {banner.kind === "success" && (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00a884]" aria-hidden="true" />
            )}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss notification"
            className="rounded-lg p-1 hover:bg-black/5"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Kanban Board */}
      <KanbanBoard
        deals={optimisticDeals}
        contactsById={contactsById}
        pendingDealId={pendingDealId}
        onMoveStage={handleMoveStage}
        onAddDealInStage={(targetStage) => openNewDealDialog(targetStage)}
      />

      {/* + New Deal Dialog */}
      <dialog
        ref={dialogRef}
        aria-labelledby="new-deal-dialog-title"
        onClose={() => setDialogOpen(false)}
        onCancel={(e) => {
          e.preventDefault();
          setDialogOpen(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setDialogOpen(false);
        }}
        className="m-auto w-[min(94vw,30rem)] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs"
      >
        <form onSubmit={(e) => void handleCreateDeal(e)} className="flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 id="new-deal-dialog-title" className="text-base font-semibold text-slate-900">
              Create New Deal
            </h2>
            <button
              type="button"
              onClick={() => setDialogOpen(false)}
              aria-label="Close new deal dialog"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-4 px-5 py-4">
            {formError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
              >
                {formError}
              </div>
            )}

            {contacts.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="font-semibold">No contacts available</p>
                <p className="mt-1 text-xs text-amber-800">
                  Add a WhatsApp contact first before creating a deal.
                </p>
                <Link
                  to="/crm/contacts"
                  className="mt-3 inline-flex items-center rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  Go to Contacts
                </Link>
              </div>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="deal-contact"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Contact <span className="text-rose-600">*</span>
                  </label>
                  <select
                    id="deal-contact"
                    required
                    value={contactId}
                    onChange={(e) => setContactId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                  >
                    {contacts.map((contact) => (
                      <option key={contact.id} value={contact.id}>
                        {contact.displayName
                          ? `${contact.displayName} (${contact.waPhone})`
                          : contact.waPhone}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="deal-title"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Deal Title <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="deal-title"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Enterprise WhatsApp Bot Setup"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="deal-stage"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Stage
                    </label>
                    <select
                      id="deal-stage"
                      value={stage}
                      onChange={(e) => setStage(e.target.value as DealStage)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                    >
                      {DEAL_STAGES.map((option) => (
                        <option key={option.key} value={option.key}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="deal-value"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Value (MYR)
                    </label>
                    <input
                      id="deal-value"
                      type="number"
                      min="0"
                      step="0.01"
                      value={valueMyr}
                      onChange={(e) => setValueMyr(e.target.value)}
                      placeholder="4500.00"
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="deal-notes"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Notes
                  </label>
                  <textarea
                    id="deal-notes"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Decision maker, requested SLA, or next follow-up…"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setDialogOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || contacts.length === 0}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#075e54] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {creating ? "Creating…" : "Create Deal"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
