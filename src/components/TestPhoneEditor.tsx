import { Plus, X } from "lucide-react";
import { useState } from "react";
import { normalizeInternationalPhone, PHONE_FORMAT_HINT } from "../lib/phone";
import { FIELD, HINT, LABEL } from "./setup/ui";

export function TestPhoneEditor({
  phones,
  onChange,
}: {
  phones: string[];
  onChange: (phones: string[]) => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const incomplete = phones.filter((phone) => !normalizeInternationalPhone(phone));

  function add() {
    const phone = normalizeInternationalPhone(input);
    if (!phone) {
      setError(`Enter the full number. ${PHONE_FORMAT_HINT}`);
      return;
    }
    if (!phones.includes(phone)) onChange([...phones, phone]);
    setInput("");
    setError(null);
  }

  return (
    <div className="space-y-2">
      <label htmlFor="test-phone-input" className={LABEL}>
        Your WhatsApp phone number
      </label>
      <div className="flex gap-2">
        <input
          id="test-phone-input"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          placeholder="+60 12-345 6789"
          aria-invalid={error ? "true" : undefined}
          aria-describedby="test-phone-hint"
          className={FIELD}
        />
        <button
          type="button"
          onClick={add}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add
        </button>
      </div>
      <p id="test-phone-hint" className={HINT}>
        {PHONE_FORMAT_HINT} Only exact matches on this list get a reply in Test mode.
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-rose-700">
          {error}
        </p>
      )}
      {phones.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Test phone numbers">
          {phones.map((phone) => (
            <li
              key={phone}
              className={`inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 font-mono text-xs font-medium ring-1 ring-inset ${
                incomplete.includes(phone)
                  ? "bg-rose-50 text-rose-900 ring-rose-300"
                  : "bg-white text-slate-800 ring-slate-300"
              }`}
            >
              {phone}
              <button
                type="button"
                onClick={() => onChange(phones.filter((p) => p !== phone))}
                aria-label={`Remove ${phone}`}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-rose-100 hover:text-rose-700"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {incomplete.length > 0 && (
        <p className="text-sm font-medium text-rose-700">
          Remove the number shown in red and add it again with its country code.
        </p>
      )}
    </div>
  );
}

/** Returns why Test mode cannot be saved with this list, or `null` when it can. */
export function getTestPhonesProblem(phones: readonly string[]): string | null {
  if (phones.length === 0) return "Add at least one phone number for Test mode.";
  return phones.every((phone) => normalizeInternationalPhone(phone))
    ? null
    : "One saved number has no country code. Remove it and add the full number.";
}
