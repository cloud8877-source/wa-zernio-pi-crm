import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  Eye,
  FileText,
  ListChecks,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  deleteKbDocumentFn,
  getDashboardOverviewFn,
  getKbDocumentDetailFn,
  testKbSearchFn,
  upsertKbDocumentFn,
  type DashboardOverview,
  type KbDocumentRow,
} from "../server/functions/app";

interface StarterTemplate {
  id: string;
  label: string;
  shortLabel: string;
  summary: string;
  title: string;
  content: string;
  icon: typeof BookOpen;
  toneClass: string;
  iconClass: string;
}

const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: "profile-hours",
    label: "Business Profile & Hours",
    shortLabel: "Profile & Hours",
    summary: "Location, opening hours, parking & contact info",
    title: "Business Profile & Opening Hours",
    icon: Clock,
    toneClass: "border-emerald-200/80 hover:border-[#00a884]/60 hover:bg-emerald-50/40",
    iconClass: "bg-emerald-50 text-[#075e54]",
    content: `# Sunny Dental Clinic — Profile & Opening Hours

## About Us
Sunny Dental Clinic is a family-friendly neighborhood dental clinic offering gentle check-ups, cleaning, whitening, and braces for adults and children.

## Location & Parking
- Address: 42 Maple Avenue, Suite 201, City Center
- Landmark: Above Harbor Bakery, next to Central Park
- Parking: Free 2-hour basement parking with ticket validation at reception

## Opening Hours
- Monday to Friday: 9:00 AM – 6:00 PM
- Saturday: 9:00 AM – 2:00 PM
- Sunday & Public Holidays: Closed

## Contact Details
- WhatsApp: +1 555 010 2030
- Phone (urgent calls only): +1 555 010 2031
- Website: https://sunnydental.example.com
`,
  },
  {
    id: "services-prices",
    label: "Services & Prices",
    shortLabel: "Services & Prices",
    summary: "Clear menu of offerings with starting prices",
    title: "Services & Price List",
    icon: ListChecks,
    toneClass: "border-sky-200/80 hover:border-sky-400 hover:bg-sky-50/40",
    iconClass: "bg-sky-50 text-sky-700",
    content: `# Sunny Dental Clinic — Services & Prices

All prices are estimates. Your dentist will confirm the exact fee after your check-up before any treatment begins.

## Routine Care
- New Patient Check-Up & X-Ray: $65
- Scaling & Polishing (Cleaning): $85 – $120
- Children's Check-Up & Fluoride: $55

## Restorative & Cosmetic
- Tooth-Colored Filling: from $110 per tooth
- Professional Teeth Whitening: $350 (60-minute session)
- Custom Night Guard: $280

## Orthodontics
- Clear Aligner Consultation: Free (includes 3D scan)
- Traditional Braces Package: from $2,400 (monthly installments available)

## Insurance & Receipts
We issue itemized digital receipts for all major dental insurance claims.
`,
  },
  {
    id: "booking-payment",
    label: "How to Book or Pay",
    shortLabel: "Book & Pay",
    summary: "Step-by-step booking, deposits & payment options",
    title: "How to Book, Reschedule & Pay",
    icon: CalendarClock,
    toneClass: "border-violet-200/80 hover:border-violet-400 hover:bg-violet-50/40",
    iconClass: "bg-violet-50 text-violet-700",
    content: `# How to Book, Reschedule & Pay

## Booking an Appointment
1. Share your preferred day and morning/afternoon slot on WhatsApp.
2. Tell us whether you are a new or returning patient and what service you need.
3. Our team confirms your slot and sends a reminder 24 hours before your visit.

## Accepted Payment Methods
- Credit & Debit Cards (Visa, Mastercard)
- Bank Transfer / QR Pay (instant confirmation)
- Cash at the front desk
- 0% interest 6-month installment plans for treatments over $1,000

## Rescheduling & Cancellations
- Please let us know at least 24 hours in advance if you need to move your booking.
- Same-day cancellations or missed appointments may carry a $25 holding fee.
`,
  },
  {
    id: "refunds-handover",
    label: "Refunds & Handover Rules",
    shortLabel: "Refunds & Handover",
    summary: "When to pause the AI and call a real person",
    title: "Refunds & When to Hand Over to a Person",
    icon: ShieldAlert,
    toneClass: "border-amber-200/80 hover:border-amber-400 hover:bg-amber-50/40",
    iconClass: "bg-amber-50 text-amber-700",
    content: `# Refunds & Human Handover Rules

## Refund Policy
- Unused prepaid deposits can be refunded in full if requested at least 48 hours before the appointment.
- Completed treatments are non-refundable, though follow-up adjustments within 14 days are free of charge.
- Never promise an automatic refund — finance reviews every refund request.

## Always Pause AI & Hand Over to a Person When:
- A customer asks for a refund, disputes an invoice, or complains about a service.
- A customer describes severe pain, swelling, bleeding, or an emergency.
- A customer asks for a custom corporate quote or bulk family discount.
- A customer asks to speak with a manager, receptionist, or real human.
`,
  },
] as const;

type SearchResultItem = {
  id: string;
  title: string;
  text: string;
  score: number;
  source: "vectorize" | "d1";
};

type DocumentDetail = {
  document: KbDocumentRow;
  rawContent: string;
  chunks: Array<{ chunkIdx: number; content: string }>;
};

export const Route = createFileRoute("/kb")({
  loader: async ({ context }) => {
    if (!context.authenticated) return null;
    return getDashboardOverviewFn();
  },
  component: KnowledgeBasePage,
});

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function formatRelevancePercent(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0;
  if (score <= 1) return Math.round(score * 100);
  return 100;
}

function KbStatusBadge({ status }: { status: KbDocumentRow["status"] }) {
  if (status === "ready") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
        <CheckCircle2 className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
        Ready
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
        <AlertCircle className="h-3.5 w-3.5 text-rose-600" aria-hidden="true" />
        Needs Attention
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
      <Clock className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
      Processing
    </span>
  );
}

function KnowledgeBasePage() {
  const loaderData = Route.useLoaderData();
  if (!loaderData) return null;
  return <KnowledgeBaseContent {...loaderData} />;
}

function KnowledgeBaseContent({ kbDocuments, profile }: DashboardOverview) {
  const router = useRouter();
  const defaultNamespace = profile.ragNamespace || "default";

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editorSectionRef = useRef<HTMLElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const advancedDetailsRef = useRef<HTMLDetailsElement>(null);
  const viewDialogRef = useRef<HTMLDialogElement>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);

  // Editor state (shared for Add & Edit)
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [namespace, setNamespace] = useState(defaultNamespace);
  const [content, setContent] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );

  // Live Test Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);

  // View dialog state
  const [viewOpen, setViewOpen] = useState(false);
  const [viewLoading, setViewLoading] = useState(false);
  const [viewError, setViewError] = useState<string | null>(null);
  const [viewTargetDoc, setViewTargetDoc] = useState<KbDocumentRow | null>(null);
  const [viewDetail, setViewDetail] = useState<DocumentDetail | null>(null);

  // Delete confirmation dialog state
  const [deleteTarget, setDeleteTarget] = useState<KbDocumentRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = viewDialogRef.current;
    if (!dialog) return;
    if (viewOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [viewOpen]);

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (!dialog) return;
    if (deleteTarget) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [deleteTarget]);

  const readyCount = kbDocuments.filter((d) => d.status === "ready").length;
  const processingCount = kbDocuments.filter((d) => d.status === "queued").length;
  const attentionCount = kbDocuments.filter((d) => d.status === "failed").length;
  const sortedDocs = [...kbDocuments].sort((a, b) => b.createdAt - a.createdAt);

  const estimatedPassages = content.trim()
    ? Math.max(1, Math.ceil(content.trim().length / 680))
    : 0;

  function focusEditor() {
    editorSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTimeout(() => titleInputRef.current?.focus({ preventScroll: true }), 180);
  }

  function resetEditor() {
    setEditingDocId(null);
    setEditingTitle(null);
    setTitle("");
    setContent("");
    setNamespace(defaultNamespace);
    setFileName(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleApplyTemplate(template: StarterTemplate) {
    setEditingDocId(null);
    setEditingTitle(null);
    setTitle(template.title);
    setContent(template.content);
    setNamespace(defaultNamespace);
    setFileName(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setFeedback({
      kind: "success",
      text: `Loaded "${template.label}" starter template. Replace the sample details with yours, then click "Save & Teach AI".`,
    });
    focusEditor();
  }

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setContent(text);
      setFileName(file.name);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.(md|markdown|txt)$/i, ""));
      }
      setFeedback(null);
    } catch {
      setFeedback({ kind: "error", text: "Could not read the selected file." });
    }
  }

  async function handleSaveDocument(e: FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    const cleanNamespace = namespace.trim() || defaultNamespace;

    if (!cleanTitle) {
      setFeedback({ kind: "error", text: "Please give this document a title." });
      return;
    }
    if (!cleanContent) {
      setFeedback({
        kind: "error",
        text: "Write or paste your business facts, or upload a .md / .txt file.",
      });
      return;
    }

    const wasEditing = Boolean(editingDocId);
    setSubmitting(true);
    setFeedback(null);
    try {
      const result = await upsertKbDocumentFn({
        data: {
          ...(editingDocId ? { docId: editingDocId } : {}),
          title: cleanTitle,
          namespace: cleanNamespace,
          content: cleanContent,
        },
      });
      resetEditor();
      if (result.status === "failed") {
        setFeedback({
          kind: "error",
          text: `Saved "${cleanTitle}", but indexing needs attention: ${result.errorMessage || "Please try saving again."}`,
        });
      } else {
        setFeedback({
          kind: "success",
          text: wasEditing
            ? `Updated "${cleanTitle}" (${result.chunkCount} searchable passage${result.chunkCount === 1 ? "" : "s"}).`
            : `Saved "${cleanTitle}" (${result.chunkCount} searchable passage${result.chunkCount === 1 ? "" : "s"}). Try testing it in the search box above!`,
        });
      }
      await router.invalidate();
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save this document.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartEdit(doc: KbDocumentRow) {
    setLoadingEditId(doc.id);
    setFeedback(null);
    try {
      const detail = await getKbDocumentDetailFn({ data: doc.id });
      if (!detail) {
        setFeedback({ kind: "error", text: "This document could not be found." });
        return;
      }
      setEditingDocId(detail.document.id);
      setEditingTitle(detail.document.title);
      setTitle(detail.document.title);
      setContent(detail.rawContent);
      setNamespace(detail.document.namespace || defaultNamespace);
      setFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (
        advancedDetailsRef.current &&
        detail.document.namespace &&
        detail.document.namespace !== defaultNamespace
      ) {
        advancedDetailsRef.current.open = true;
      }
      focusEditor();
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not load document for editing.",
      });
    } finally {
      setLoadingEditId(null);
    }
  }

  async function handleOpenView(doc: KbDocumentRow) {
    setViewTargetDoc(doc);
    setViewDetail(null);
    setViewError(null);
    setViewLoading(true);
    setViewOpen(true);
    try {
      const detail = await getKbDocumentDetailFn({ data: doc.id });
      if (!detail) {
        setViewError("This document is no longer available.");
      } else {
        setViewDetail(detail);
      }
    } catch (err) {
      setViewError(err instanceof Error ? err.message : "Could not load document details.");
    } finally {
      setViewLoading(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteKbDocumentFn({ data: { docId: deleteTarget.id } });
      if (editingDocId === deleteTarget.id) {
        resetEditor();
      }
      const deletedTitle = deleteTarget.title;
      setDeleteTarget(null);
      setFeedback({ kind: "success", text: `Deleted "${deletedTitle}".` });
      await router.invalidate();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete this document.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleTestSearch(e: FormEvent) {
    e.preventDefault();
    const cleanQuery = searchQuery.trim();
    if (!cleanQuery) {
      setSearchError("Type a customer question first, like \"What time do you open?\"");
      return;
    }
    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const res = await testKbSearchFn({
        data: {
          query: cleanQuery,
          namespace: namespace.trim() || defaultNamespace,
        },
      });
      setSearchResults(res.results);
    } catch (err) {
      setSearchResults([]);
      setSearchError(err instanceof Error ? err.message : "Search failed. Please try again.");
    } finally {
      setSearching(false);
    }
  }

  function handleClearSearch() {
    setSearchQuery("");
    setHasSearched(false);
    setSearchError(null);
    setSearchResults([]);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await router.invalidate();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-3.5 sm:px-5 lg:px-6">
      {/* Compact Top Toolbar: Step pills + Inline Test Search */}
      <section
        aria-label="Knowledge tools and live search"
        className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs"
      >
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Inline 3-step pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[#075e54]">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#075e54] text-[10px] font-bold text-white">
                1
              </span>
              Add facts
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50/50 px-2.5 py-1 text-slate-700">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#00a884] text-[10px] font-bold text-white">
                2
              </span>
              Smart passages
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200/80 bg-sky-50/60 px-2.5 py-1 text-sky-900">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-600 text-[10px] font-bold text-white">
                3
              </span>
              Test below
            </span>
          </div>

          {/* Inline "Test What Your AI Knows" Search */}
          <search className="w-full xl:max-w-2xl">
            <form
              onSubmit={(e) => void handleTestSearch(e)}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <div className="relative min-w-0 flex-1">
                <label htmlFor="kb-test-search" className="visually-hidden">
                  Test What Your AI Knows
                </label>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="kb-test-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (searchError) setSearchError(null);
                  }}
                  placeholder="Test what your AI knows — e.g. opening hours, refunds…"
                  className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#00a884] focus:bg-white sm:text-sm"
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="submit"
                  disabled={searching}
                  className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#075e54] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#054a42] disabled:opacity-60 sm:flex-none"
                >
                  {searching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {searching ? "Searching…" : "Test Search"}
                </button>
                {(hasSearched || searchError) && (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>
            </form>
          </search>
        </div>

        {/* Collapsible Search Results Panel (only rendered after search or error) */}
        {(hasSearched || searchError) && (
          <div className="mt-3 border-t border-slate-100 pt-3" aria-live="polite">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700">
                Search results
                {searchQuery.trim() ? ` for "${searchQuery.trim()}"` : ""}
              </p>
              <button
                type="button"
                onClick={handleClearSearch}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            </div>

            {searchError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
              >
                {searchError}
              </div>
            )}

            {hasSearched && !searching && !searchError && (
              searchResults.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  {kbDocuments.length === 0 ? (
                    <>
                      No documents saved yet. Click a starter template on the right, save it, and
                      try searching again.
                    </>
                  ) : (
                    <>
                      No matching passages found for{" "}
                      <span className="font-semibold text-slate-900">"{searchQuery.trim()}"</span>.
                      Try phrasing it differently or add a document covering this topic.
                    </>
                  )}
                </div>
              ) : (
                <ul className="grid gap-2.5 md:grid-cols-2">
                  {searchResults.map((hit) => {
                    const pct = formatRelevancePercent(hit.score);
                    const isAiSearch = hit.source === "vectorize";
                    return (
                      <li
                        key={hit.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-slate-900">
                              {hit.title || "Untitled Document"}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                isAiSearch
                                  ? "border border-violet-200 bg-violet-50 text-violet-800"
                                  : "border border-sky-200 bg-sky-50 text-sky-800"
                              }`}
                            >
                              {isAiSearch ? "AI Search" : "Keyword Match"}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <div
                              className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200"
                              aria-hidden="true"
                            >
                              <div
                                className="h-full rounded-full bg-[#00a884] transition-all"
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                            <span className="text-[11px] font-semibold text-slate-700 tabular-nums">
                              {pct}%
                            </span>
                          </div>
                        </div>
                        <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                          {hit.text}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )
            )}
          </div>
        )}
      </section>

      {/* Main 2-Column Side-by-Side Master-Detail Workspace */}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* Left: Saved Knowledge Documents */}
        <section
          aria-labelledby="kb-library-heading"
          className="min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="kb-library-heading" className="text-sm font-semibold text-slate-900">
                Saved Knowledge Documents
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#075e54] tabular-nums">
                <CheckCircle2 className="h-3 w-3 text-[#00a884]" aria-hidden="true" />
                {readyCount} Ready
              </span>
              {processingCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 tabular-nums">
                  <Clock className="h-3 w-3 text-amber-600" aria-hidden="true" />
                  {processingCount} Processing
                </span>
              )}
              {attentionCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 tabular-nums">
                  <AlertCircle className="h-3 w-3 text-rose-600" aria-hidden="true" />
                  {attentionCount} Attention
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              aria-label="Refresh Status"
              title="Refresh Status"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-2xs transition hover:bg-slate-50 hover:text-[#075e54] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>

          {sortedDocs.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <BookOpen className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="mt-2.5 text-sm font-semibold text-slate-900">
                No business documents saved yet
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
                Pick one of the starter templates on the right to see how a complete FAQ looks,
                then customize it for your business.
              </p>
              <button
                type="button"
                onClick={() => handleApplyTemplate(STARTER_TEMPLATES[0])}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-[#075e54] transition hover:bg-emerald-100"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Load Starter Template
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th scope="col" className="px-4 py-2.5">
                      Title
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                      Passages
                    </th>
                    <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                      Updated
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedDocs.map((doc) => {
                    const isEditingThis = editingDocId === doc.id;
                    const isLoadingEdit = loadingEditId === doc.id;
                    return (
                      <tr
                        key={doc.id}
                        className={`transition ${
                          isEditingThis ? "bg-amber-50/50" : "hover:bg-slate-50/70"
                        }`}
                      >
                        <td className="px-4 py-2.5 align-middle">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-slate-900">
                              {doc.title}
                            </span>
                            {isEditingThis && (
                              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                Editing
                              </span>
                            )}
                            {doc.namespace && doc.namespace !== "default" && (
                              <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                {doc.namespace}
                              </span>
                            )}
                          </div>
                          {doc.errorMessage && (
                            <p className="mt-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
                              {doc.errorMessage}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-middle whitespace-nowrap">
                          <KbStatusBadge status={doc.status} />
                        </td>
                        <td className="px-3 py-2.5 align-middle whitespace-nowrap text-slate-600 tabular-nums">
                          {doc.chunkCount}
                        </td>
                        <td className="px-3 py-2.5 align-middle whitespace-nowrap text-slate-500 tabular-nums">
                          {formatDate(doc.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleOpenView(doc)}
                              aria-label={`View ${doc.title}`}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                              View
                            </button>

                            <button
                              type="button"
                              disabled={isLoadingEdit}
                              onClick={() => void handleStartEdit(doc)}
                              aria-label={`Edit ${doc.title}`}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#075e54] shadow-2xs transition hover:bg-emerald-100 disabled:opacity-60"
                            >
                              {isLoadingEdit ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              Edit
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setDeleteTarget(doc);
                              }}
                              aria-label={`Delete ${doc.title}`}
                              className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 shadow-2xs transition hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right: Add / Edit Document Editor */}
        <section
          ref={editorSectionRef}
          aria-labelledby="kb-editor-heading"
          className="min-w-0 scroll-mt-16 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs lg:col-span-5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="kb-editor-heading" className="text-sm font-semibold text-slate-900">
                {editingDocId ? "Edit Document" : "Add / Edit Document"}
              </h2>
              <p className="text-[11px] text-slate-500">
                Start from a template chip, paste notes, or import a .md / .txt file. Or{" "}
                <Link
                  to="/setup"
                  search={{ step: "business" }}
                  className="font-semibold text-[#075e54] underline underline-offset-2"
                >
                  answer guided questions
                </Link>
                .
              </p>
            </div>
          </div>

          {/* 4 Compact 1-Click Starter Template Chips */}
          <div aria-label="Starter templates" className="mt-3 flex flex-wrap gap-1.5">
            {STARTER_TEMPLATES.map((template) => {
              const Icon = template.icon;
              return (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => handleApplyTemplate(template)}
                  title={template.summary}
                  className={`inline-flex items-center gap-1.5 rounded-full border bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition ${template.toneClass}`}
                >
                  <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{template.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {editingDocId && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <div className="min-w-0 flex-1">
                <span className="font-semibold">Editing: </span>
                <span className="break-words">{editingTitle || title}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetEditor();
                  setFeedback(null);
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Cancel
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveDocument(e)} className="mt-3 space-y-3">
            {feedback && (
              <div
                role={feedback.kind === "error" ? "alert" : "status"}
                aria-live="polite"
                className={`rounded-xl border px-3 py-2 text-xs font-medium ${
                  feedback.kind === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-900"
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Compact Title + File Import row */}
            <div className="grid gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label htmlFor="kb-title" className="block text-[11px] font-semibold text-slate-700">
                  Document Title <span className="text-rose-600">*</span>
                </label>
                <input
                  ref={titleInputRef}
                  id="kb-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Opening Hours & Location"
                  className="mt-1 min-h-9 w-full rounded-xl border border-slate-200 px-3 py-1.5 text-sm text-slate-900 focus:border-[#00a884]"
                />
              </div>

              <div className="sm:col-span-5">
                <div className="flex items-center justify-between gap-1">
                  <label htmlFor="kb-file" className="block text-[11px] font-semibold text-slate-700">
                    Import .md / .txt
                  </label>
                  {fileName && (
                    <span className="inline-flex max-w-[90px] items-center gap-0.5 truncate text-[10px] font-medium text-[#075e54]">
                      <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{fileName}</span>
                    </span>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  id="kb-file"
                  type="file"
                  accept=".md,.markdown,.txt,text/markdown,text/plain"
                  onChange={(e) => void handleFileSelect(e)}
                  className="mt-1 block h-9 w-full cursor-pointer rounded-xl border border-dashed border-slate-300 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 file:mr-2 file:cursor-pointer file:rounded-md file:border-0 file:bg-white file:px-2 file:py-0.5 file:text-[11px] file:font-semibold file:text-slate-700 file:shadow-2xs hover:border-[#00a884]/60"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="kb-content" className="block text-[11px] font-semibold text-slate-700">
                  Business Facts &amp; Answers <span className="text-rose-600">*</span>
                </label>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {content.length.toLocaleString()} chars · ~{estimatedPassages} passage
                  {estimatedPassages === 1 ? "" : "s"}
                </span>
              </div>
              <textarea
                id="kb-content"
                rows={10}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write prices, hours, FAQs, booking steps, or policies your AI should know…"
                className="mt-1 w-full resize-y rounded-xl border border-slate-200 px-3 py-2 text-sm leading-relaxed text-slate-900 focus:border-[#00a884]"
              />
            </div>

            {/* Native disclosure for Advanced topic tag */}
            <details
              ref={advancedDetailsRef}
              className="group rounded-xl border border-slate-200 bg-slate-50/70"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-semibold text-slate-700 marker:content-none [&::-webkit-details-marker]:hidden">
                <span>Advanced: Topic tag</span>
                <ChevronDown
                  className="h-3.5 w-3.5 text-slate-400 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="border-t border-slate-200 px-3 py-2.5">
                <label
                  htmlFor="kb-namespace"
                  className="block text-[11px] font-medium text-slate-700"
                >
                  Topic tag (namespace)
                </label>
                <input
                  id="kb-namespace"
                  type="text"
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  placeholder={defaultNamespace}
                  className="mt-1 min-h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-[#00a884]"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Leave as <code className="rounded bg-slate-200/70 px-1">{defaultNamespace}</code>{" "}
                  unless you run separate knowledge sets for different brands or departments.
                </p>
              </div>
            </details>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#00a884] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#075e54] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {submitting
                ? editingDocId
                  ? "Updating…"
                  : "Saving…"
                : editingDocId
                  ? "Update & Re-index"
                  : "Save & Index"}
            </button>
          </form>
        </section>
      </div>

      {/* View Document Native <dialog> */}
      <dialog
        ref={viewDialogRef}
        aria-labelledby="kb-view-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          setViewOpen(false);
        }}
        onClick={(event) => {
          if (event.target === viewDialogRef.current) {
            setViewOpen(false);
          }
        }}
        className="m-auto w-[min(46rem,calc(100dvw-2rem))] max-h-[85dvh] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/55 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="kb-view-dialog-title"
                  className="truncate text-base font-bold text-slate-900"
                >
                  {viewDetail?.document.title || viewTargetDoc?.title || "Document Details"}
                </h2>
                {(viewDetail?.document || viewTargetDoc) && (
                  <KbStatusBadge status={(viewDetail?.document || viewTargetDoc)!.status} />
                )}
              </div>
              {viewTargetDoc && (
                <p className="mt-0.5 text-xs text-slate-500">
                  {viewDetail?.chunks.length ?? viewTargetDoc.chunkCount} searchable passage
                  {(viewDetail?.chunks.length ?? viewTargetDoc.chunkCount) === 1 ? "" : "s"} ·
                  Updated {formatDate(viewTargetDoc.createdAt)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setViewOpen(false)}
              aria-label="Close document viewer"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {viewLoading && (
              <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-[#00a884]" aria-hidden="true" />
                Loading full document and passages…
              </div>
            )}

            {viewError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
              >
                {viewError}
              </div>
            )}

            {viewDetail && !viewLoading && (
              <>
                <section aria-label="Full document text">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Full Document Text
                  </h3>
                  <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed whitespace-pre-wrap text-slate-800">
                    {viewDetail.rawContent}
                  </div>
                </section>

                <section aria-label="Indexed searchable passages">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Searchable Passages ({viewDetail.chunks.length})
                  </h3>
                  {viewDetail.chunks.length === 0 ? (
                    <p className="mt-2 rounded-xl border border-dashed border-slate-200 px-4 py-5 text-center text-xs text-slate-500">
                      No searchable passages indexed yet.
                    </p>
                  ) : (
                    <ol className="mt-2 space-y-2.5">
                      {viewDetail.chunks.map((chunk) => (
                        <li
                          key={chunk.chunkIdx}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs"
                        >
                          <div className="mb-1.5 flex items-center justify-between">
                            <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#075e54]">
                              Passage #{chunk.chunkIdx + 1}
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {chunk.content.length} chars
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                            {chunk.content}
                          </p>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
            {viewDetail && (
              <button
                type="button"
                onClick={() => {
                  const doc = viewDetail.document;
                  setViewOpen(false);
                  setEditingDocId(doc.id);
                  setEditingTitle(doc.title);
                  setTitle(doc.title);
                  setContent(viewDetail.rawContent);
                  setNamespace(doc.namespace || defaultNamespace);
                  setFileName(null);
                  focusEditor();
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#075e54] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#054a42]"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                Edit This Document
              </button>
            )}
            <button
              type="button"
              onClick={() => setViewOpen(false)}
              className="inline-flex min-h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Close
            </button>
          </div>
        </div>
      </dialog>

      {/* Delete Confirmation Native <dialog> */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="kb-delete-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!deleting) setDeleteTarget(null);
        }}
        onClick={(event) => {
          if (!deleting && event.target === deleteDialogRef.current) {
            setDeleteTarget(null);
          }
        }}
        className="m-auto w-[min(28rem,calc(100dvw-2rem))] rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl backdrop:bg-slate-900/55 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <Trash2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="kb-delete-dialog-title" className="text-base font-bold text-slate-900">
              Delete this document?
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              <strong className="text-slate-900">{deleteTarget?.title}</strong> and all of its
              searchable passages will be permanently removed. Your AI will stop using it
              immediately.
            </p>
          </div>
        </div>

        {deleteError && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
          >
            {deleteError}
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            disabled={deleting}
            onClick={() => setDeleteTarget(null)}
            className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleConfirmDelete()}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            {deleting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {deleting ? "Deleting…" : "Yes, Delete"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
