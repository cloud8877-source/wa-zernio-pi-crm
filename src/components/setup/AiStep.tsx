import { ExternalLink } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  AI_PROVIDERS,
  decodeModel,
  encodeModel,
  modelOptionsWithCurrent,
} from "../../lib/ai-providers";
import { formatWhen } from "../../lib/onboarding";
import { describePreviewSource, type PreviewSource } from "../../lib/preview-source";
import type { PlaygroundRunResult } from "../../server/do/conversation-agent";
import {
  runPlaygroundSimulationFn,
  saveCredentialsFn,
  saveModelRoutingFn,
} from "../../server/functions/app";
import { PreviewSourceBadge } from "../PreviewSourceBadge";
import { WhatsAppBubblePreview } from "../WhatsAppBubblePreview";
import type { StepProps } from "./types";
import {
  Disclosure,
  FactList,
  FIELD,
  HINT,
  LABEL,
  Notice,
  PRIMARY_BUTTON,
  StepHeader,
  useAction,
} from "./ui";

export function AiStep({ overview, hub, loadedAt, refresh }: StepProps) {
  const { profile, setup } = overview;
  const options = modelOptionsWithCurrent(profile.primaryProvider, profile.primaryModel);
  const [selected, setSelected] = useState(
    encodeModel(profile.primaryProvider, profile.primaryModel),
  );
  const [keyInput, setKeyInput] = useState("");
  const [question, setQuestion] = useState("What are your opening hours?");
  const [answer, setAnswer] = useState<{
    question: string;
    result: PlaygroundRunResult;
    source: PreviewSource;
  } | null>(null);
  const { busy, error, run } = useAction();

  const model = decodeModel(selected);
  const provider = AI_PROVIDERS.find((p) => p.provider === model.provider);
  const models = options.filter((option) => option.provider === model.provider);
  const savedKey = provider?.key ? hub.credentials.keys[provider.key.name] : null;
  const hasSavedKey = savedKey ? !savedKey.isPlaceholder : false;

  function chooseProvider(id: string) {
    const first = options.find((option) => option.provider === id);
    if (first) setSelected(encodeModel(first.provider, first.modelId));
    setKeyInput("");
    setAnswer(null);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      setAnswer(null);
      if (provider?.key && keyInput.trim()) {
        await saveCredentialsFn({ data: { [provider.key.name]: keyInput.trim() } });
        setKeyInput("");
      }
      await saveModelRoutingFn({
        data: {
          primaryProvider: model.provider,
          primaryModel: model.modelId,
          fallbackProvider: profile.fallbackProvider,
          fallbackModel: profile.fallbackModel,
        },
      });
      const message = question.trim() || "What are your opening hours?";
      const result = await runPlaygroundSimulationFn({
        data: {
          message,
          provider: model.provider,
          modelId: model.modelId,
          sandboxSessionKey: `setup-${Date.now().toString(36)}`,
        },
      });
      setAnswer({ question: message, result, source: describePreviewSource(result, model) });
      await refresh();
    }, "Could not get a test answer. Please try again.");
  }

  return (
    <div className="space-y-5">
      <StepHeader title="Choose the AI that writes your replies">
        Pick one provider. You pay that provider directly. This choice does not turn replies on.
      </StepHeader>

      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="sr-only">AI provider</legend>
          {AI_PROVIDERS.map((info) => (
            <div
              key={info.provider}
              className={`rounded-xl border p-3.5 transition ${
                info.provider === model.provider
                  ? "border-[#00a884] bg-emerald-50/60 ring-2 ring-[#00a884]/20"
                  : "border-slate-200 bg-white hover:border-slate-300"
              }`}
            >
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="ai-provider"
                  value={info.provider}
                  checked={info.provider === model.provider}
                  onChange={() => chooseProvider(info.provider)}
                  className="mt-1 h-4 w-4 shrink-0"
                />
                <span className="text-sm">
                  <span className="block font-semibold text-slate-900">{info.title}</span>
                  <span className="block text-slate-600">{info.description}</span>
                  <span className="mt-1 block text-slate-800">{info.cost}</span>
                </span>
              </label>
              <a
                href={info.pricingUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 ml-7 inline-flex items-center gap-1 text-xs font-semibold text-[#075e54] underline underline-offset-2"
              >
                {info.title} pricing
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          ))}
        </fieldset>

        {models.length > 1 && (
          <div className="space-y-1.5">
            <label htmlFor="setup-model" className={LABEL}>
              Model
            </label>
            <select
              id="setup-model"
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setAnswer(null);
              }}
              className={FIELD}
            >
              {models.map((option) => (
                <option key={option.modelId} value={encodeModel(option.provider, option.modelId)}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {provider?.key && (
          <div className="space-y-1.5">
            <label htmlFor="setup-ai-key" className={LABEL}>
              {provider.title} API key
            </label>
            <input
              id="setup-ai-key"
              type="password"
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              placeholder={hasSavedKey ? "Saved. Paste a new key to replace it." : provider.key.placeholder}
              autoComplete="off"
              spellCheck={false}
              className={FIELD}
            />
            <p className={HINT}>
              {hasSavedKey
                ? `A key is saved (${savedKey?.maskedPreview ?? "hidden"}). `
                : "Create a key in your provider account. "}
              Keys are encrypted before they are saved. Never paste one into a chat.
            </p>
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="setup-question" className={LABEL}>
            Ask a question a customer would ask
          </label>
          <input
            id="setup-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            className={FIELD}
          />
          <p className={HINT}>
            Nothing goes to WhatsApp. The provider may charge for this one answer.
          </p>
        </div>

        <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
          {busy ? "Asking…" : "Save and get a test answer"}
        </button>
      </form>

      {error && <Notice tone="error">{error}</Notice>}

      {answer && (
        <section
          aria-label="Test answer"
          aria-live="polite"
          className="wa-chat-canvas space-y-2 rounded-2xl border border-slate-300 p-4"
        >
          <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-2 text-sm text-slate-900 shadow-xs">
            {answer.question}
          </p>
          {answer.result.bubbles.map((bubble, index) => (
            <div key={index} className="flex justify-start">
              <WhatsAppBubblePreview bubble={bubble} />
            </div>
          ))}
          <PreviewSourceBadge source={answer.source} />
        </section>
      )}
      {answer?.source.isRealAnswer && !setup.aiReady && (
        <Notice tone="success" title="Your AI answered">
          <p>Check that the answer is right. The phone test in step 5 then verifies it on WhatsApp.</p>
        </Notice>
      )}
      {answer && !answer.source.isRealAnswer && (
        <Notice tone="warn" title="Your AI is not ready yet">
          <p>
            {answer.source.kind === "simulated"
              ? provider?.key
                ? `Save your ${provider.title} API key, then try again.`
                : "Workers AI needs the deployed app. On your own computer, choose another provider to get a real answer."
              : "Check the key, your balance with the provider and the chosen model, then try again."}
          </p>
        </Notice>
      )}

      <FactList
        items={[
          {
            label: "Selected model",
            value: `${profile.primaryProvider}/${profile.primaryModel}`,
            ok: true,
          },
          {
            label: "Verified by a WhatsApp test",
            value: formatWhen(setup.aiVerifiedAt, loadedAt),
            ok: setup.aiReady,
          },
        ]}
      />

      <Disclosure summary="What happens if this AI is unavailable?">
        <p>
          The app tries your backup model, {profile.fallbackProvider}/{profile.fallbackModel}, which
          may also be billed. You can change it in Settings, under AI Keys &amp; Models.
        </p>
      </Disclosure>
    </div>
  );
}
