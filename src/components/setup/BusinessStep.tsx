import { Link } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  buildFaqDocument,
  EMPTY_FAQ,
  type FaqAnswers,
  type FaqPrice,
  GUIDED_FAQ_TITLE,
  listUnanswered,
  parseFaqDocument,
  validateFaq,
} from "../../lib/faq-builder";
import { getKbDocumentDetailFn, upsertKbDocumentFn } from "../../server/functions/app";
import type { StepProps } from "./types";
import {
  FIELD,
  HINT,
  LABEL,
  Notice,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  StepHeader,
  TEXT_LINK,
  useAction,
} from "./ui";

const TEXT_QUESTIONS = [
  {
    key: "about",
    label: "What do you do?",
    placeholder: "We are a family bakery in Penang. We make bread, cakes and pastries.",
  },
  {
    key: "hours",
    label: "When are you open?",
    placeholder: "Tuesday to Sunday, 8 AM to 5 PM. Closed on Monday and public holidays.",
  },
  {
    key: "booking",
    label: "How do customers book or order?",
    placeholder: "Send the date, time and what you need. We confirm every order by message.",
  },
  {
    key: "policies",
    label: "What are your policies?",
    placeholder: "Deposits, cancellations, refunds, delivery areas, payment methods.",
  },
  {
    key: "handover",
    label: "When should a person reply instead?",
    placeholder: "Refunds, complaints, urgent problems, or when someone asks for a person.",
  },
] as const;

type Stage = "loading" | "form" | "review" | "saved";

export function BusinessStep({ overview, refresh }: StepProps) {
  const namespace = overview.profile.ragNamespace || "default";
  const existingId = overview.kbDocuments.find(
    (doc) => doc.title === GUIDED_FAQ_TITLE && doc.namespace === namespace,
  )?.id;

  const [docId, setDocId] = useState(existingId);
  const [stage, setStage] = useState<Stage>(existingId ? "loading" : "form");
  const [answers, setAnswers] = useState<FaqAnswers>(EMPTY_FAQ);
  const [draft, setDraft] = useState("");
  /** Set when the saved text was edited by hand and no longer fits the questions. */
  const [textOnly, setTextOnly] = useState(false);
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    if (!existingId || stage !== "loading") return;
    let cancelled = false;
    getKbDocumentDetailFn({ data: existingId })
      .then((detail) => {
        if (cancelled) return;
        const parsed = detail && parseFaqDocument(detail.rawContent);
        if (parsed) setAnswers(parsed);
        else if (detail) {
          setDraft(detail.rawContent);
          setTextOnly(true);
        }
        setStage(detail && !parsed ? "review" : "form");
      })
      .catch(() => {
        if (cancelled) return;
        // Saving an empty form here would replace facts that could not be shown.
        setError("Your saved facts could not be loaded. Reload the page to try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [existingId, stage, setError]);

  function setText(key: keyof Omit<FaqAnswers, "services">, value: string) {
    setAnswers((previous) => ({ ...previous, [key]: value }));
  }

  function setService(index: number, change: Partial<FaqPrice>) {
    setAnswers((previous) => ({
      ...previous,
      services: previous.services.map((s, i) => (i === index ? { ...s, ...change } : s)),
    }));
  }

  function handleReview(event: FormEvent) {
    event.preventDefault();
    const problem = validateFaq(answers);
    setError(problem);
    if (problem) return;
    setDraft(buildFaqDocument(answers));
    setStage("review");
  }

  function handleBackToQuestions() {
    const parsed = parseFaqDocument(draft);
    if (!parsed) {
      setError(
        "Your edits no longer fit the questions. Keep editing here, or undo the changes to the headings.",
      );
      return;
    }
    setError(null);
    setAnswers(parsed);
    setStage("form");
  }

  function handleSave() {
    void run(async () => {
      if (!draft.trim()) throw new Error("Add at least one fact before you save.");
      const result = await upsertKbDocumentFn({
        data: {
          ...(docId ? { docId } : {}),
          title: GUIDED_FAQ_TITLE,
          content: draft.trim(),
          namespace,
        },
      });
      setDocId(result.docId);
      if (result.status === "failed") {
        throw new Error(
          `Your facts were saved, but the AI can't search them yet. ${result.errorMessage ?? "Save again to retry."}`,
        );
      }
      setStage("saved");
      await refresh();
    }, "Could not save your facts. Please try again.");
  }

  const missing = listUnanswered(answers);

  return (
    <div className="space-y-5">
      <StepHeader title="Tell the AI about your business">
        Answer in your own words. Leave out anything you don&apos;t want customers to see.
      </StepHeader>

      {error && <Notice tone="error">{error}</Notice>}
      {stage === "loading" && !error && <p className={HINT}>Loading your saved facts…</p>}

      {stage === "form" && (
        <form onSubmit={handleReview} className="space-y-5" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="faq-business-name" className={LABEL}>
              Business name
            </label>
            <input
              id="faq-business-name"
              value={answers.businessName}
              onChange={(event) => setText("businessName", event.target.value)}
              autoComplete="organization"
              placeholder="Harbor Bakery"
              className={FIELD}
            />
          </div>

          {TEXT_QUESTIONS.slice(0, 2).map((question) => (
            <TextQuestion
              key={question.key}
              question={question}
              value={answers[question.key]}
              onChange={(value) => setText(question.key, value)}
            />
          ))}

          <fieldset className="space-y-2">
            <legend className={LABEL}>What do you sell, and for how much?</legend>
            {answers.services.map((service, index) => (
              <div key={index} className="flex gap-2">
                <input
                  aria-label={`Service or product ${index + 1}`}
                  value={service.name}
                  onChange={(event) => setService(index, { name: event.target.value })}
                  placeholder="Birthday cake"
                  className={`${FIELD} min-w-0 flex-[3]`}
                />
                <input
                  aria-label={`Price ${index + 1}`}
                  value={service.price}
                  onChange={(event) => setService(index, { price: event.target.value })}
                  placeholder="From RM 90"
                  className={`${FIELD} min-w-0 flex-[2]`}
                />
                <button
                  type="button"
                  disabled={answers.services.length === 1}
                  onClick={() =>
                    setAnswers((previous) => ({
                      ...previous,
                      services: previous.services.filter((_, i) => i !== index),
                    }))
                  }
                  aria-label={`Remove row ${index + 1}`}
                  className="inline-flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-30"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setAnswers((previous) => ({
                  ...previous,
                  services: [...previous.services, { name: "", price: "" }],
                }))
              }
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-[#075e54] hover:text-[#00a884]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add another
            </button>
          </fieldset>

          {TEXT_QUESTIONS.slice(2).map((question) => (
            <TextQuestion
              key={question.key}
              question={question}
              value={answers[question.key]}
              onChange={(value) => setText(question.key, value)}
            />
          ))}

          <button type="submit" className={PRIMARY_BUTTON}>
            Review my facts
          </button>
        </form>
      )}

      {stage === "review" && (
        <div className="space-y-4">
          {!textOnly && missing.length > 0 && (
            <Notice tone="info">
              <p>
                You left out {missing.join(", ")}. You can add them later. Until then, the AI has no
                facts to answer those questions.
              </p>
            </Notice>
          )}
          <div className="space-y-1.5">
            <label htmlFor="faq-draft" className={LABEL}>
              Check the facts the AI will use
            </label>
            <textarea
              id="faq-draft"
              rows={14}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className={`${FIELD} leading-relaxed`}
            />
            <p className={HINT}>You can edit the text here. Nothing is saved until you click Save.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={handleSave} className={PRIMARY_BUTTON}>
              {busy ? "Saving…" : "Save facts"}
            </button>
            {!textOnly && (
              <button type="button" onClick={handleBackToQuestions} className={SECONDARY_BUTTON}>
                Back to the questions
              </button>
            )}
          </div>
        </div>
      )}

      {stage === "saved" && (
        <Notice tone="success" title="Your facts are saved">
          <p>The AI can now use them in test replies.</p>
          <button type="button" onClick={() => setStage("review")} className={TEXT_LINK}>
            Edit them again
          </button>
        </Notice>
      )}

      <p className={HINT}>
        Have a price list or policy file?{" "}
        <Link to="/kb" className={TEXT_LINK}>
          Add it in Business Knowledge
        </Link>
        , where you can also use templates and manage every document.
      </p>
    </div>
  );
}

function TextQuestion({
  question,
  value,
  onChange,
}: {
  question: (typeof TEXT_QUESTIONS)[number];
  value: string;
  onChange: (value: string) => void;
}) {
  const id = `faq-${question.key}`;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={LABEL}>
        {question.label}
      </label>
      <textarea
        id={id}
        rows={3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={question.placeholder}
        className={FIELD}
      />
    </div>
  );
}
