import {
  createRootRoute,
  type ErrorComponentProps,
  HeadContent,
  Outlet,
  Scripts,
  useRouter,
} from "@tanstack/react-router";
import { AlertCircle, Eye, EyeOff, Lock, MessageSquare, ShieldCheck } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { AppShell } from "../components/AppShell";
import {
  getAuthSessionFn,
  getDashboardOverviewFn,
  loginWithPasscodeFn,
  logoutAdminFn,
} from "../server/functions/app";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "WA Zernio CRM · Pi SDK" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  beforeLoad: async () => {
    const session = await getAuthSessionFn();
    return {
      authenticated: session.authenticated,
      usingDevFallback: session.usingDevFallback,
    };
  },
  loader: async ({ context }) => {
    let globalPaused = false;
    if (context.authenticated) {
      try {
        const overview = await getDashboardOverviewFn();
        globalPaused = overview.globalPaused;
      } catch {
        globalPaused = false;
      }
    }
    return {
      authenticated: context.authenticated,
      usingDevFallback: context.usingDevFallback,
      globalPaused,
    };
  },
  shellComponent: RootShell,
  component: RootLayout,
  errorComponent: RootErrorBoundary,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="bg-slate-50 text-slate-900 antialiased">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootLayout() {
  const { authenticated, usingDevFallback, globalPaused } = Route.useLoaderData();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logoutAdminFn();
      await router.invalidate();
    } finally {
      setLoggingOut(false);
    }
  };

  if (!authenticated) {
    return (
      <AdminPasscodeSignIn
        usingDevFallback={usingDevFallback}
        onSuccess={() => router.invalidate()}
      />
    );
  }

  return (
    <AppShell globalPaused={globalPaused} onLogout={handleLogout} loggingOut={loggingOut}>
      <Outlet />
    </AppShell>
  );
}

function RootErrorBoundary({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const message = error instanceof Error ? error.message : String(error ?? "Unexpected error");

  if (message.toLowerCase().includes("unauthorized")) {
    return (
      <AdminPasscodeSignIn
        usingDevFallback={false}
        onSuccess={async () => {
          reset();
          await router.invalidate();
        }}
      />
    );
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3 text-rose-700">
          <AlertCircle className="h-6 w-6 shrink-0" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-slate-900">Something went wrong</h1>
        </div>
        <p className="mt-3 text-sm text-slate-600">{message}</p>
        <div className="mt-5 flex gap-3">
          <button
            type="button"
            onClick={() => {
              reset();
              void router.invalidate();
            }}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#075e54] px-4 py-2 text-sm font-semibold text-white hover:bg-[#054a42]"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Go to Overview
          </a>
        </div>
      </div>
    </main>
  );
}

function AdminPasscodeSignIn({
  usingDevFallback,
  onSuccess,
}: {
  usingDevFallback: boolean;
  onSuccess: () => Promise<void> | void;
}) {
  const [passcode, setPasscode] = useState("");
  const [showPasscode, setShowPasscode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!passcode.trim()) {
      setError("Please enter the admin passcode.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await loginWithPasscodeFn({ data: { passcode } });
      if (!result.ok) {
        setError(result.error || "Invalid passcode");
        return;
      }
      setPasscode("");
      await onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-b from-slate-50 via-emerald-50/30 to-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-8 shadow-lg shadow-slate-900/5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#075e54] text-white shadow-xs">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-slate-900">
                WA Zernio CRM
              </span>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-[#075e54] ring-1 ring-inset ring-emerald-600/20">
                Pi SDK
              </span>
            </div>
            <p className="text-xs text-slate-500">WhatsApp Business Concierge</p>
          </div>
        </div>

        <div className="mt-6">
          <h1 className="text-xl font-bold tracking-tight text-slate-950">
            Admin Passcode Sign-In
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Enter your workspace admin passcode to access live conversations, CRM deals, and the
            sandbox playground.
          </p>
        </div>

        {usingDevFallback && (
          <div
            role="note"
            className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900"
          >
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">Local development mode</p>
                <p className="mt-0.5 text-amber-800">
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">ADMIN_PASSCODE</code>{" "}
                  is not set. Use{" "}
                  <code className="rounded bg-amber-100 px-1 py-0.5 font-mono font-semibold">
                    dev-passcode
                  </code>{" "}
                  for local testing.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={async () => {
                setSubmitting(true);
                setError(null);
                try {
                  const result = await loginWithPasscodeFn({
                    data: { passcode: "dev-passcode" },
                  });
                  if (!result.ok) {
                    setError(result.error || "Invalid passcode");
                    return;
                  }
                  await onSuccess();
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : "Sign-in failed. Please try again.",
                  );
                } finally {
                  setSubmitting(false);
                }
              }}
              className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-amber-700 disabled:opacity-60"
            >
              One-Click Preview Sign-In
            </button>
          </div>
        )}

        <form method="post" onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-passcode"
              className="block text-sm font-medium text-slate-800"
            >
              Admin passcode <span aria-hidden="true" className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                <Lock className="h-4 w-4" aria-hidden="true" />
              </div>
              <input
                id="admin-passcode"
                name="passcode"
                type={showPasscode ? "text" : "password"}
                value={passcode}
                onChange={(event) => {
                  setPasscode(event.target.value);
                  if (error) setError(null);
                }}
                autoComplete="current-password"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                required
                aria-invalid={error ? "true" : undefined}
                aria-describedby={error ? "passcode-error" : "passcode-hint"}
                className="min-h-12 w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-12 pl-10 text-base text-slate-900 shadow-2xs transition-colors placeholder:text-slate-400 focus:border-[#00a884]"
                placeholder="Enter admin passcode"
              />
              <button
                type="button"
                onClick={() => setShowPasscode((prev) => !prev)}
                aria-pressed={showPasscode}
                aria-label={showPasscode ? "Hide passcode" : "Show passcode"}
                className="absolute inset-y-0 right-1 flex w-11 items-center justify-center rounded-lg text-slate-500 hover:text-slate-800"
              >
                {showPasscode ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <p id="passcode-hint" className="text-xs text-slate-500">
              Sessions are stored in an HttpOnly HMAC-signed cookie for 7 days.
            </p>
          </div>

          {error && (
            <div
              id="passcode-error"
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#075e54] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#054a42] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Verifying passcode…" : "Unlock Workspace"}
          </button>
        </form>
      </div>
    </main>
  );
}
