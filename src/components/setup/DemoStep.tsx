import { RotateCcw, UserCheck } from "lucide-react";
import { useState } from "react";
import { SCRIPTED_SOURCE } from "../../lib/preview-source";
import { PreviewSourceBadge } from "../PreviewSourceBadge";
import { SECONDARY_BUTTON, StepHeader } from "./ui";

const FACTS = [
  { label: "Opening hours", value: "Tuesday to Sunday, 8 AM to 5 PM. Closed on Monday." },
  { label: "Birthday cake", value: "From RM 90. Order two days ahead." },
  { label: "Refunds", value: "A person checks every refund request." },
] as const;

interface Exchange {
  id: string;
  question: string;
  answer: string;
  personReply?: string;
}

const EXCHANGES: readonly Exchange[] = [
  {
    id: "hours",
    question: "Are you open on Monday?",
    answer: "Hi! We're closed on Monday. We're open Tuesday to Sunday, from 8 AM to 5 PM.",
  },
  {
    id: "price",
    question: "How much is a birthday cake?",
    answer:
      "Birthday cakes start from RM 90. Please order two days ahead. What day do you need it for?",
  },
  {
    id: "refund",
    question: "I want a refund for my order.",
    answer: "I'm sorry about that. I've asked a team member to help you with the refund.",
    personReply: "Hi, this is Maya from Harbor Bakery. Could you send me your order number?",
  },
];

export function DemoStep() {
  const [shown, setShown] = useState<readonly Exchange[]>([EXCHANGES[0]]);
  const remaining = EXCHANGES.filter((exchange) => !shown.includes(exchange));

  return (
    <div className="space-y-5">
      <StepHeader title="See how it answers a customer">
        This is a made-up bakery. The AI answers from the facts you give it, and passes the chat to a
        person when it should not decide alone.
      </StepHeader>

      <div className="grid items-start gap-4 md:grid-cols-5">
        <section
          aria-labelledby="demo-facts"
          className="rounded-2xl border border-slate-200 bg-slate-50 p-4 md:col-span-2"
        >
          <h2 id="demo-facts" className="text-sm font-bold text-slate-900">
            Harbor Bakery&apos;s facts
          </h2>
          <dl className="mt-3 space-y-3 text-sm">
            {FACTS.map((fact) => (
              <div key={fact.label}>
                <dt className="font-semibold text-slate-800">{fact.label}</dt>
                <dd className="text-slate-600">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section
          aria-label="Sample WhatsApp chat"
          className="overflow-hidden rounded-2xl border border-slate-300 md:col-span-3"
        >
          <p className="bg-[#075e54] px-4 py-3 text-sm font-semibold text-white">Harbor Bakery</p>
          <div className="wa-chat-canvas space-y-3 px-3 py-4" aria-live="polite">
            {shown.map((exchange) => (
              <div key={exchange.id} className="space-y-2">
                <p className="mr-auto w-fit max-w-[85%] rounded-2xl rounded-tl-sm bg-white px-3.5 py-2 text-sm text-slate-900 shadow-xs">
                  <span className="sr-only">Customer: </span>
                  {exchange.question}
                </p>
                <div className="flex flex-col items-end gap-1">
                  <p className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-2 text-sm text-slate-900 shadow-xs">
                    <span className="sr-only">Reply: </span>
                    {exchange.answer}
                  </p>
                  <PreviewSourceBadge source={SCRIPTED_SOURCE} />
                </div>
                {exchange.personReply && (
                  <>
                    <p className="mx-auto flex w-fit items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-slate-700">
                      <UserCheck className="h-3.5 w-3.5 text-[#075e54]" aria-hidden="true" />
                      The AI is paused in this chat. A person takes over.
                    </p>
                    <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-sm bg-sky-50 px-3.5 py-2 text-sm text-slate-900 shadow-xs ring-1 ring-sky-200">
                      <span className="sr-only">Person: </span>
                      {exchange.personReply}
                    </p>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 border-t border-slate-200 bg-white p-3">
            {remaining.map((exchange) => (
              <button
                key={exchange.id}
                type="button"
                onClick={() => setShown((previous) => [...previous, exchange])}
                className="min-h-11 rounded-full border border-emerald-300 bg-emerald-50 px-4 py-2 text-left text-sm font-medium text-[#075e54] transition hover:bg-emerald-100"
              >
                {exchange.question}
              </button>
            ))}
            {remaining.length === 0 && (
              <button
                type="button"
                onClick={() => setShown([EXCHANGES[0]])}
                className={SECONDARY_BUTTON}
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Start again
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
