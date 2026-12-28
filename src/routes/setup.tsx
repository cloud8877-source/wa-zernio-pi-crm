import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import type { ReactNode } from "react";
import { AiStep } from "../components/setup/AiStep";
import { BusinessStep } from "../components/setup/BusinessStep";
import { DemoStep } from "../components/setup/DemoStep";
import { LiveStep } from "../components/setup/LiveStep";
import { TestStep } from "../components/setup/TestStep";
import type { StepProps } from "../components/setup/types";
import { Disclosure, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_LINK } from "../components/setup/ui";
import { WhatsAppStep } from "../components/setup/WhatsAppStep";
import { StartChoices } from "../components/StartChoices";
import { isModelConfigured, SERVICE_COSTS } from "../lib/ai-providers";
import {
  getNextStep,
  getSetupProgress,
  getStepAfterSkip,
  getStepDone,
  parseSetupStep,
  SETUP_STEPS,
  type SetupStepId,
} from "../lib/onboarding";
import { getReplyStatus } from "../lib/reply-status";
import {
  type DashboardOverview,
  getDashboardOverviewFn,
  getSettingsHubFn,
  type SettingsHubData,
} from "../server/functions/app";

export const Route = createFileRoute("/setup")({
  validateSearch: (search: Record<string, unknown>): { step?: SetupStepId } => {
    const step = parseSetupStep(search.step);
    return step ? { step } : {};
  },
  loader: async ({
    context,
  }): Promise<{ overview: DashboardOverview; hub: SettingsHubData; loadedAt: number } | null> => {
    if (!context.authenticated) return null;
    const [overview, hub] = await Promise.all([getDashboardOverviewFn(), getSettingsHubFn()]);
    return { overview, hub, loadedAt: Date.now() };
  },
  component: SetupPage,
});

const STEP_CONTENT: Record<SetupStepId, (props: StepProps) => ReactNode> = {
  demo: () => <DemoStep />,
  business: (props) => <BusinessStep {...props} />,
  ai: (props) => <AiStep {...props} />,
  whatsapp: (props) => <WhatsAppStep {...props} />,
  test: (props) => <TestStep {...props} />,
  live: (props) => <LiveStep {...props} />,
};

function SetupPage() {
  const data = Route.useLoaderData();
  const { step } = Route.useSearch();
  const router = useRouter();
  if (!data) return null;

  const { overview, hub } = data;
  const progress = {
    ...overview,
    aiConfigured: isModelConfigured(overview.profile.primaryProvider, hub),
  };
  if (!step) return <SetupStart overview={progress} />;

  const done = getStepDone(progress);
  const canMoveOn = step === "demo" || done[step];
  const next = canMoveOn ? getNextStep(progress, step) : getStepAfterSkip(progress, step);
  const index = SETUP_STEPS.findIndex((s) => s.id === step);
  const previous = SETUP_STEPS[index - 1];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 px-4 py-4 sm:px-6 sm:py-6">
      <nav aria-label="Setup steps">
        <p className="mb-2 text-sm font-semibold text-slate-700 sm:hidden">
          Step {index + 1} of {SETUP_STEPS.length}: {SETUP_STEPS[index].title}
        </p>
        <ol className="flex gap-1.5 sm:gap-2">
          {SETUP_STEPS.map((item, i) => {
            const current = item.id === step;
            return (
              <li key={item.id} className="min-w-0 flex-1">
                <Link
                  to="/setup"
                  search={{ step: item.id }}
                  aria-current={current ? "step" : undefined}
                  aria-label={`Step ${i + 1}: ${item.title}${done[item.id] ? " (done)" : ""}`}
                  className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-1.5 text-xs font-semibold transition ${
                    current
                      ? "border-[#075e54] bg-[#075e54] text-white"
                      : done[item.id]
                        ? "border-emerald-200 bg-emerald-50 text-[#075e54] hover:bg-emerald-100"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                  }`}
                >
                  {done[item.id] ? (
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="tabular-nums">{i + 1}</span>
                  )}
                  <span className="hidden truncate sm:inline">{item.short}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="saas-card rounded-2xl p-4 sm:p-6">
        {STEP_CONTENT[step]({
          ...data,
          refresh: () => router.invalidate(),
        })}
      </div>

      <div className="flex items-center justify-between gap-2">
        <Link
          to="/setup"
          search={previous ? { step: previous.id } : {}}
          className={SECONDARY_BUTTON}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Link>
        {step !== "live" && (
          <Link
            to="/setup"
            search={{ step: next }}
            className={canMoveOn ? PRIMARY_BUTTON : SECONDARY_BUTTON}
          >
            {canMoveOn ? "Next" : "Skip for now"}:{" "}
            {SETUP_STEPS.find((s) => s.id === next)?.short}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        )}
      </div>
    </div>
  );
}

function SetupStart({ overview }: { overview: DashboardOverview & { aiConfigured: boolean } }) {
  const status = getReplyStatus(overview);
  const done = getStepDone(overview);
  const progress = getSetupProgress(overview);

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">
          Set up AI replies for your WhatsApp
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
          Replies: <strong className="text-slate-900">{status.label}</strong>. {status.detail}
        </p>
      </div>

      <StartChoices />

      <section aria-labelledby="setup-steps" className="saas-card rounded-2xl p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="setup-steps" className="text-base font-bold text-slate-900">
            The six steps
          </h2>
          <p className="text-sm text-slate-600 tabular-nums">
            {progress.done} of {progress.total} done, plus the demo
          </p>
        </div>
        <ol className="mt-2 divide-y divide-slate-100">
          {SETUP_STEPS.map((step, i) => (
            <li key={step.id}>
              <Link
                to="/setup"
                search={{ step: step.id }}
                className="group flex min-h-12 items-center gap-3 py-2 text-sm"
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    done[step.id] ? "bg-[#00a884] text-white" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {done[step.id] ? <Check className="h-4 w-4" aria-hidden="true" /> : i + 1}
                </span>
                <span className="flex-1 font-semibold text-slate-900 group-hover:text-[#075e54]">
                  {step.title}
                </span>
                <span className="text-xs text-slate-500">
                  {step.id === "demo"
                    ? "Optional"
                    : !done[step.id]
                      ? "To do"
                      : step.id === "ai" && !overview.setup.aiReady
                        ? "Key saved, not verified"
                        : "Done"}
                </span>
                <ArrowRight className="h-4 w-4 text-slate-300" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <div className="space-y-2">
        <Disclosure summary="What does it cost?">
          <dl className="space-y-2">
            {SERVICE_COSTS.map((service) => (
              <div key={service.name}>
                <dt className="font-semibold text-slate-900">{service.name}</dt>
                <dd>
                  {service.cost}
                  {service.url && (
                    <>
                      {" "}
                      <a href={service.url} target="_blank" rel="noreferrer" className={TEXT_LINK}>
                        Details
                      </a>
                    </>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <p>The demo is free. It uses no provider.</p>
        </Disclosure>
        <Disclosure summary="Optional: let an AI assistant help">
          <p>
            Claude Desktop can help with your facts and test replies, with no terminal. Claude Code,
            Codex and Cursor work too. You don&apos;t need one to finish setup.{" "}
            <Link to="/settings" search={{ tab: "security" }} className={TEXT_LINK}>
              Set up assistant access
            </Link>
          </p>
        </Disclosure>
      </div>
    </div>
  );
}
