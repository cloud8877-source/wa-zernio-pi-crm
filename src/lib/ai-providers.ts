import { isLocalAddress } from "./onboarding";
import { SUPPORTED_MODEL_OPTIONS, type SupportedModelOption } from "./models";

export type AiKeyName =
  | "OPENCODE_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "OPENAI_API_KEY"
  | "GEMINI_API_KEY";

export interface AiProviderInfo {
  provider: string;
  title: string;
  description: string;
  cost: string;
  pricingUrl: string;
  /** Absent for Workers AI, which uses the Cloudflare account the app runs on. */
  key?: { name: AiKeyName; placeholder: string };
}

export const AI_PROVIDERS: readonly AiProviderInfo[] = [
  {
    provider: "cloudflare",
    title: "Cloudflare Workers AI",
    description: "No extra account or key. Works once the app is deployed to Cloudflare.",
    cost: "Cloudflare bills usage above its included allowance.",
    pricingUrl: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
  },
  {
    provider: "opencode-go",
    title: "OpenCode Go",
    description: "One key for Kimi, GLM and DeepSeek models.",
    cost: "OpenCode bills you directly.",
    pricingUrl: "https://opencode.ai/",
    key: { name: "OPENCODE_API_KEY", placeholder: "oc_sk_..." },
  },
  {
    provider: "anthropic",
    title: "Anthropic Claude",
    description: "Claude Sonnet, using your own Anthropic key.",
    cost: "Anthropic bills you for each reply.",
    pricingUrl: "https://claude.com/pricing",
    key: { name: "ANTHROPIC_API_KEY", placeholder: "sk-ant-..." },
  },
  {
    provider: "openai",
    title: "OpenAI",
    description: "GPT-4o Mini, using your own OpenAI key.",
    cost: "OpenAI bills you for each reply. A ChatGPT plan does not cover it.",
    pricingUrl: "https://openai.com/api/pricing/",
    key: { name: "OPENAI_API_KEY", placeholder: "sk-..." },
  },
  {
    provider: "google",
    title: "Google Gemini",
    description: "Gemini Pro, using a key from Google AI Studio.",
    cost: "Google bills usage above any free allowance on your account.",
    pricingUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    key: { name: "GEMINI_API_KEY", placeholder: "AIza..." },
  },
];

export const SERVICE_COSTS: ReadonlyArray<{ name: string; cost: string; url?: string }> = [
  {
    name: "This app",
    cost: "Free, open-source software (MIT). You run it on your own account.",
    url: "https://github.com/cloud8877-source/wa-zernio-pi-crm",
  },
  {
    name: "Cloudflare",
    cost: "Hosts the app. The Workers Paid plan has a monthly minimum, and heavy use costs extra.",
    url: "https://developers.cloudflare.com/workers/platform/pricing/",
  },
  {
    name: "Zernio",
    cost: "Connects your WhatsApp number. Check its current plans.",
    url: "https://zernio.com/pricing",
  },
  {
    name: "Meta (WhatsApp)",
    cost: "May charge for messages, depending on the type and country.",
    url: "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing",
  },
  {
    name: "Your AI provider",
    cost: "May charge for each reply, including test replies. Compare providers in step 3.",
  },
];

const MODEL_VALUE_SEP = "::";

export function encodeModel(provider: string, modelId: string): string {
  return `${provider}${MODEL_VALUE_SEP}${modelId}`;
}

export function decodeModel(value: string): { provider: string; modelId: string } {
  const index = value.indexOf(MODEL_VALUE_SEP);
  if (index === -1) return { provider: "cloudflare", modelId: value };
  return {
    provider: value.slice(0, index),
    modelId: value.slice(index + MODEL_VALUE_SEP.length),
  };
}

/** Keeps a saved model that is not in the supported list selectable. */
export function modelOptionsWithCurrent(provider: string, modelId: string): SupportedModelOption[] {
  const known = SUPPORTED_MODEL_OPTIONS.some(
    (option) => option.provider === provider && option.modelId === modelId,
  );
  if (known || !modelId.trim()) return [...SUPPORTED_MODEL_OPTIONS];
  return [
    { provider, modelId, label: `Current: ${provider}/${modelId}` },
    ...SUPPORTED_MODEL_OPTIONS,
  ];
}

/** Whether a model has what it needs to answer. Only a real test reply shows that it works. */
export function isModelConfigured(
  provider: string,
  hub: {
    credentials: { keys: Record<AiKeyName, { isPlaceholder: boolean }> };
    mcpUrl: string;
  },
): boolean {
  const info = AI_PROVIDERS.find((item) => item.provider === provider);
  if (!info) return false;
  return info.key ? !hub.credentials.keys[info.key.name].isPlaceholder : !isLocalAddress(hub.mcpUrl);
}
