import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import {
  CheckCircle2,
  Clock,
  Pencil,
  Plus,
  Search,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import {
  createDealFn,
  listContactsAndDealsFn,
  upsertContactFn,
  type ContactRow,
  type DealRow,
  type DealStage,
} from "../../server/functions/app";
import { DEAL_STAGES } from "../../components/KanbanBoard";

const WINDOW_24H_MS = 24 * 60 * 60 * 1000;

export const Route = createFileRoute("/crm/contacts")({
  loader: async ({ context }) => {
    if (!context.authenticated) return null;
    const data = await listContactsAndDealsFn();
    return { ...data, loadedAt: Date.now() };
  },
  component: ContactsPage,
});

function parseTags(tagsJson: string | null | undefined): string[] {
  if (!tagsJson) return [];
  try {
    const parsed = JSON.parse(tagsJson);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string" && item.trim() !== "");
    }
  } catch {
    return [];
  }
  return [];
}

function formatTimestamp(timestamp: number | null): string {
  if (!timestamp) return "Never";
  return new Intl.DateTimeFormat("en-MY", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function scoreBadgeClass(score: number): string {
  if (score >= 75) return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (score >= 40) return "border-amber-200 bg-amber-50 text-amber-800";
  return "border-slate-200 bg-slate-100 text-slate-600";
}

function isWindowOpen(lastInboundAt: number | null, now: number): boolean {
  if (!lastInboundAt) return false;
  return now - lastInboundAt < WINDOW_24H_MS;
}

function ContactsPage() {
  const loaderData = Route.useLoaderData();
  if (!loaderData) return null;
  return <ContactsContent {...loaderData} />;
}

function ContactsContent({
  contacts,
  deals,
  loadedAt,
}: {
  contacts: ContactRow[];
  deals: DealRow[];
  loadedAt: number;
}) {
  const router = useRouter();
  const searchInputId = useId();

  const [query, setQuery] = useState("");
  const [banner, setBanner] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Contact modal state
  const contactDialogRef = useRef<HTMLDialogElement>(null);
  const [contactDialogOpen, setContactDialogOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<ContactRow | null>(null);
  const [waPhone, setWaPhone] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [leadScore, setLeadScore] = useState("0");
  const [tagsInput, setTagsInput] = useState("");
  const [notes, setNotes] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);
  const [savingContact, setSavingContact] = useState(false);

  // Deal modal state
  const dealDialogRef = useRef<HTMLDialogElement>(null);
  const [dealDialogOpen, setDealDialogOpen] = useState(false);
  const [dealContact, setDealContact] = useState<ContactRow | null>(null);
  const [dealTitle, setDealTitle] = useState("");
  const [dealStage, setDealStage] = useState<DealStage>("new");
  const [dealValueMyr, setDealValueMyr] = useState("");
  const [dealNotes, setDealNotes] = useState("");
  const [dealError, setDealError] = useState<string | null>(null);
  const [savingDeal, setSavingDeal] = useState(false);

  useEffect(() => {
    const dialog = contactDialogRef.current;
    if (!dialog) return;
    if (contactDialogOpen && !dialog.open) dialog.showModal();
    if (!contactDialogOpen && dialog.open) dialog.close();
  }, [contactDialogOpen]);

  useEffect(() => {
    const dialog = dealDialogRef.current;
    if (!dialog) return;
    if (dealDialogOpen && !dialog.open) dialog.showModal();
    if (!dealDialogOpen && dialog.open) dialog.close();
  }, [dealDialogOpen]);

  const dealsCountByContact = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const deal of deals) {
      counts[deal.contactId] = (counts[deal.contactId] ?? 0) + 1;
    }
    return counts;
  }, [deals]);

  const filteredContacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((contact) => {
      const tags = parseTags(contact.tagsJson).join(" ").toLowerCase();
      return (
        (contact.displayName ?? "").toLowerCase().includes(q) ||
        contact.waPhone.toLowerCase().includes(q) ||
        (contact.company ?? "").toLowerCase().includes(q) ||
        (contact.email ?? "").toLowerCase().includes(q) ||
        tags.includes(q)
      );
    });
  }, [contacts, query]);

  const openWindowCount = useMemo(
    () => contacts.filter((c) => isWindowOpen(c.lastInboundAt, loadedAt)).length,
    [contacts, loadedAt],
  );
  const avgScore = useMemo(() => {
    if (contacts.length === 0) return 0;
    return Math.round(contacts.reduce((sum, c) => sum + c.leadScore, 0) / contacts.length);
  }, [contacts]);

  function openAddContactModal() {
    setEditingContact(null);
    setWaPhone("");
    setDisplayName("");
    setCompany("");
    setEmail("");
    setLeadScore("50");
    setTagsInput("");
    setNotes("");
    setContactError(null);
    setContactDialogOpen(true);
  }

  function openEditContactModal(contact: ContactRow) {
    setEditingContact(contact);
    setWaPhone(contact.waPhone);
    setDisplayName(contact.displayName ?? "");
    setCompany(contact.company ?? "");
    setEmail(contact.email ?? "");
    setLeadScore(String(contact.leadScore));
    setTagsInput(parseTags(contact.tagsJson).join(", "));
    setNotes(contact.notes ?? "");
    setContactError(null);
    setContactDialogOpen(true);
  }

  function openNewDealModal(contact: ContactRow) {
    setDealContact(contact);
    setDealTitle(contact.company ? `${contact.company} — WhatsApp Opportunity` : "");
    setDealStage("new");
    setDealValueMyr("0");
    setDealNotes("");
    setDealError(null);
    setDealDialogOpen(true);
  }

  async function handleSaveContact(e: FormEvent) {
    e.preventDefault();
    const cleanedPhone = waPhone.trim();
    if (!cleanedPhone) {
      setContactError("WhatsApp phone number is required.");
      return;
    }
    const numericScore = Math.max(0, Math.min(100, Math.round(Number(leadScore) || 0)));
    const tags = tagsInput
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

    setSavingContact(true);
    setContactError(null);
    try {
      await upsertContactFn({
        data: {
          id: editingContact?.id,
          waPhone: cleanedPhone,
          displayName: displayName.trim() || undefined,
          company: company.trim() || undefined,
          email: email.trim() || undefined,
          leadScore: numericScore,
          tags,
          notes: notes.trim() || undefined,
        },
      });
      setContactDialogOpen(false);
      setBanner({
        kind: "success",
        text: editingContact
          ? `Updated contact ${displayName.trim() || cleanedPhone}.`
          : `Added contact ${displayName.trim() || cleanedPhone}.`,
      });
      await router.invalidate();
    } catch (err) {
      setContactError(err instanceof Error ? err.message : "Could not save contact.");
    } finally {
      setSavingContact(false);
    }
  }

  async function handleCreateDeal(e: FormEvent) {
    e.preventDefault();
    if (!dealContact) return;
    const title = dealTitle.trim();
    if (!title) {
      setDealError("Deal title is required.");
      return;
    }
    const parsedAmount = Number(dealValueMyr);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setDealError("Enter a valid non-negative value in MYR.");
      return;
    }

    setSavingDeal(true);
    setDealError(null);
    try {
      await createDealFn({
        data: {
          contactId: dealContact.id,
          title,
          stage: dealStage,
          valueMinor: Math.round(parsedAmount * 100),
          currency: "MYR",
          notes: dealNotes.trim() || undefined,
        },
      });
      setDealDialogOpen(false);
      setBanner({
        kind: "success",
        text: `Created deal "${title}" for ${dealContact.displayName || dealContact.waPhone}.`,
      });
      await router.invalidate();
    } catch (err) {
      setDealError(err instanceof Error ? err.message : "Could not create deal.");
    } finally {
      setSavingDeal(false);
    }
  }

  function handleBackdropClick(
    event: React.MouseEvent<HTMLDialogElement>,
    close: () => void,
  ) {
    if (event.target === event.currentTarget) {
      close();
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-3.5 px-4 py-3.5 sm:px-5 lg:px-6">
      {/* Compact Single-Row Toolbar: KPI Pills + Search + CTA */}
      <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-xs xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 tabular-nums">
            <Users className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>{contacts.length} Total</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-[#075e54] tabular-nums">
            <Clock className="h-3.5 w-3.5 text-[#00a884]" aria-hidden="true" />
            <span>{openWindowCount} 24h Open</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800 tabular-nums">
            <Wallet className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
            <span>Avg Score {avgScore}/100</span>
          </span>
          <span className="text-xs text-slate-500 tabular-nums" aria-live="polite">
            {filteredContacts.length} of {contacts.length} shown
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:w-72 sm:flex-none">
            <label htmlFor={searchInputId} className="sr-only">
              Search contacts by name, phone, company, email, or tag
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id={searchInputId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, phone, company, tag…"
              className="min-h-9 w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 transition focus:border-[#00a884] focus:bg-white focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25 sm:text-sm"
            />
          </div>

          <button
            type="button"
            onClick={openAddContactModal}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#00a884] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#075e54] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00a884]"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Customer
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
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

      {/* Responsive Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs">
        <div
          role="region"
          aria-label="Contacts table"
          tabIndex={0}
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#00a884]"
        >
          {filteredContacts.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <Users className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                {contacts.length === 0 ? "No contacts yet" : "No matching contacts"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {contacts.length === 0
                  ? "Contacts are created automatically from inbound WhatsApp webhooks or manually here."
                  : "Try clearing your search filter."}
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[54rem] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-5 py-3">
                    Contact
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Phone / Email
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Lead Score
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Tags
                  </th>
                  <th scope="col" className="px-4 py-3">
                    24h Window
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Last Inbound
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredContacts.map((contact) => {
                  const tags = parseTags(contact.tagsJson);
                  const windowOpen = isWindowOpen(contact.lastInboundAt, loadedAt);
                  const dealCount = dealsCountByContact[contact.id] ?? 0;

                  return (
                    <tr key={contact.id} className="transition hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 align-top">
                        <div className="font-semibold text-slate-900">
                          {contact.displayName || "Unnamed contact"}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {contact.company || "No company"}
                          {dealCount > 0 && (
                            <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                              {dealCount} deal{dealCount === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="font-mono text-xs font-medium text-slate-800">
                          {contact.waPhone}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {contact.email || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${scoreBadgeClass(contact.leadScore)}`}
                        >
                          {contact.leadScore}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        {tags.length === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            windowOpen
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                              : "border-slate-200 bg-slate-100 text-slate-600"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              windowOpen ? "bg-[#00a884]" : "bg-slate-400"
                            }`}
                            aria-hidden="true"
                          />
                          {windowOpen ? "Open" : "Closed"}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatTimestamp(contact.lastInboundAt)}
                      </td>
                      <td className="px-5 py-3.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openNewDealModal(contact)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-[#075e54] transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00a884]"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            New Deal
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditContactModal(contact)}
                            aria-label={`Edit ${contact.displayName || contact.waPhone}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00a884]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Add/Edit Contact Dialog */}
      <dialog
        ref={contactDialogRef}
        aria-labelledby="contact-dialog-title"
        onClose={() => setContactDialogOpen(false)}
        onCancel={(e) => {
          e.preventDefault();
          setContactDialogOpen(false);
        }}
        onClick={(e) => handleBackdropClick(e, () => setContactDialogOpen(false))}
        className="m-auto w-[min(94vw,32rem)] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs"
      >
        <form onSubmit={(e) => void handleSaveContact(e)} className="flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h2 id="contact-dialog-title" className="text-base font-semibold text-slate-900">
              {editingContact ? "Edit Contact" : "Add Contact"}
            </h2>
            <button
              type="button"
              onClick={() => setContactDialogOpen(false)}
              aria-label="Close contact dialog"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-4 px-5 py-4">
            {contactError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
              >
                {contactError}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="contact-phone"
                  className="block text-xs font-semibold text-slate-700"
                >
                  WhatsApp Phone <span className="text-rose-600">*</span>
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="+60123456789"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Display Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Aina Rahman"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-company"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Company
                </label>
                <input
                  id="contact-company"
                  type="text"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Klang Logistics Sdn Bhd"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="aina@example.com"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-score"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Lead Score (0–100)
                </label>
                <input
                  id="contact-score"
                  type="number"
                  min={0}
                  max={100}
                  value={leadScore}
                  onChange={(e) => setLeadScore(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="contact-tags"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Tags <span className="font-normal text-slate-400">(comma-separated)</span>
                </label>
                <input
                  id="contact-tags"
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="vip, enterprise, inbound-wa"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="contact-notes"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Notes
                </label>
                <textarea
                  id="contact-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Context, budget, or follow-up notes…"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setContactDialogOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingContact}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#075e54] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingContact
                ? "Saving…"
                : editingContact
                  ? "Save Changes"
                  : "Create Contact"}
            </button>
          </div>
        </form>
      </dialog>

      {/* New Deal Dialog */}
      <dialog
        ref={dealDialogRef}
        aria-labelledby="contact-deal-dialog-title"
        onClose={() => setDealDialogOpen(false)}
        onCancel={(e) => {
          e.preventDefault();
          setDealDialogOpen(false);
        }}
        onClick={(e) => handleBackdropClick(e, () => setDealDialogOpen(false))}
        className="m-auto w-[min(94vw,30rem)] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/45 backdrop:backdrop-blur-xs"
      >
        <form onSubmit={(e) => void handleCreateDeal(e)} className="flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 id="contact-deal-dialog-title" className="text-base font-semibold text-slate-900">
                New Deal
              </h2>
              {dealContact && (
                <p className="text-xs text-slate-500">
                  For {dealContact.displayName || dealContact.waPhone}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDealDialogOpen(false)}
              aria-label="Close new deal dialog"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-4 px-5 py-4">
            {dealError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
              >
                {dealError}
              </div>
            )}

            <div>
              <label htmlFor="cdeal-title" className="block text-xs font-semibold text-slate-700">
                Deal Title <span className="text-rose-600">*</span>
              </label>
              <input
                id="cdeal-title"
                type="text"
                required
                value={dealTitle}
                onChange={(e) => setDealTitle(e.target.value)}
                placeholder="Annual WhatsApp Automation Plan"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="cdeal-stage" className="block text-xs font-semibold text-slate-700">
                  Stage
                </label>
                <select
                  id="cdeal-stage"
                  value={dealStage}
                  onChange={(e) => setDealStage(e.target.value as DealStage)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                >
                  {DEAL_STAGES.map((stage) => (
                    <option key={stage.key} value={stage.key}>
                      {stage.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="cdeal-value" className="block text-xs font-semibold text-slate-700">
                  Value (MYR)
                </label>
                <input
                  id="cdeal-value"
                  type="number"
                  min="0"
                  step="0.01"
                  value={dealValueMyr}
                  onChange={(e) => setDealValueMyr(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 tabular-nums focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cdeal-notes" className="block text-xs font-semibold text-slate-700">
                Notes
              </label>
              <textarea
                id="cdeal-notes"
                rows={3}
                value={dealNotes}
                onChange={(e) => setDealNotes(e.target.value)}
                placeholder="Scope, requested timeline, or pricing notes…"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#00a884] focus:outline-2 focus:outline-offset-0 focus:outline-[#00a884]/25"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setDealDialogOpen(false)}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingDeal}
              className="inline-flex items-center gap-2 rounded-xl bg-[#00a884] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#075e54] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingDeal ? "Creating…" : "Create Deal"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
