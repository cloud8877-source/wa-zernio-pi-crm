import { useRouter } from "@tanstack/react-router";
import { PauseCircle } from "lucide-react";
import { pauseAiFn } from "../server/functions/app";
import { useAction } from "./setup/ui";

/** Turns AI replies off for every chat with one click. */
export function PauseButton({ label, className }: { label: string; className: string }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await pauseAiFn();
            await router.invalidate();
          }, "Could not turn replies off. Please try again.")
        }
        className={className}
      >
        <PauseCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {busy ? "Turning off…" : label}
      </button>
      {error && (
        <span role="alert" className="text-xs font-semibold text-rose-700">
          {error}
        </span>
      )}
    </span>
  );
}
