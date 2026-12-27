import { Link } from "@tanstack/react-router";
import { ArrowRight, MessageCircle, PlayCircle } from "lucide-react";

/** The two ways to start, shown on Home and at the top of setup. */
export function StartChoices() {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Link
        to="/setup"
        search={{ step: "demo" }}
        className="group flex flex-col gap-3 rounded-2xl bg-[#075e54] p-5 text-white shadow-md shadow-emerald-950/15 transition hover:bg-[#054a42]"
      >
        <PlayCircle className="h-7 w-7 text-[#7ef2d4]" aria-hidden="true" />
        <span>
          <span className="flex items-center gap-2 text-lg font-bold">
            Try a demo
            <ArrowRight
              className="h-4 w-4 transition group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-emerald-50/90">
            See a sample chat. No account, key or phone needed.
          </span>
        </span>
      </Link>
      <Link
        to="/setup"
        search={{ step: "whatsapp" }}
        className="group flex flex-col gap-3 rounded-2xl border border-slate-300 bg-white p-5 text-slate-900 shadow-xs transition hover:border-[#00a884]"
      >
        <MessageCircle className="h-7 w-7 text-[#00a884]" aria-hidden="true" />
        <span>
          <span className="flex items-center gap-2 text-lg font-bold">
            Connect my number
            <ArrowRight
              className="h-4 w-4 transition group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-slate-600">
            Link WhatsApp, then test on your own phone. You choose when to go live.
          </span>
        </span>
      </Link>
    </div>
  );
}
