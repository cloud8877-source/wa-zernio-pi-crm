import { createModels, type AuthContext, type MutableModels } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { opencodeProvider } from "@earendil-works/pi-ai/providers/opencode";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import type { PiModel } from "agents/harness/pi";
import { createAI, type AI } from "agents/models/pi-ai";
import { SUPPORTED_MODEL_OPTIONS, type SupportedModelOption } from "../../lib/models";

export { SUPPORTED_MODEL_OPTIONS, type SupportedModelOption };

export const DEFAULT_FALLBACK_MODEL_ID = "@cf/zai-org/glm-4.7-flash";

function isConfiguredKey(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.endsWith("_replace_me") ||
    lower.endsWith("_placeholder") ||
    lower === "replace_me" ||
    lower === "placeholder"
  ) {
    return false;
  }
  return true;
}

function isLocalAppUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.includes("localhost") || url.includes("127.0.0.1");
}

/**
 * Checks whether the requested model provider has usable live credentials in `env`.
 * Rejects placeholder secrets and treats local-dev Workers AI bindings as offline.
 */
export function hasLiveModelCredentials(env: Env, provider: string): boolean {
  const normalized = provider.trim().toLowerCase();
  switch (normalized) {
    case "opencode-go":
    case "opencode":
      return isConfiguredKey(env.OPENCODE_API_KEY);
    case "anthropic":
      return isConfiguredKey(env.ANTHROPIC_API_KEY);
    case "openai":
      return isConfiguredKey(env.OPENAI_API_KEY);
    case "google":
    case "gemini":
      return isConfiguredKey(env.GEMINI_API_KEY);
    case "cloudflare":
    case "workers-ai":
    case "cloudflare-workers-ai": {
      const hasAiBinding = Boolean((env as unknown as Record<string, unknown>).AI);
      return hasAiBinding && !isLocalAppUrl(env.PUBLIC_APP_URL);
    }
    default:
      return false;
  }
}

export interface ModelCollection {
  models: MutableModels;
  cfAi: AI;
  resolveModel: (provider?: string, modelId?: string) => PiModel;
}

export function buildModelCollection(env: Env): ModelCollection {
  const envMap = env as unknown as Record<string, unknown>;

  const authContext: AuthContext = {
    async env(name: string): Promise<string | undefined> {
      const val = envMap[name];
      if (!isConfiguredKey(val)) return undefined;
      return (val as string).trim();
    },
    async fileExists(): Promise<boolean> {
      return false;
    },
  };

  const cfAi = createAI({ binding: env.AI });

  const models = createModels({
    authContext,
    identity: {
      client: "wa-crm-agent/1.0.0",
      attribution: {
        name: "wa-crm-agent",
        url:
          typeof envMap.PUBLIC_APP_URL === "string" && envMap.PUBLIC_APP_URL.trim().length > 0
            ? envMap.PUBLIC_APP_URL.trim()
            : "https://wa-crm.local",
      },
    },
  });

  models.setProvider(cfAi.provider);
  models.setProvider(opencodeGoProvider());
  models.setProvider(opencodeProvider());
  models.setProvider(anthropicProvider());
  models.setProvider(googleProvider());
  models.setProvider(openaiProvider());

  const resolveModel = (provider?: string, modelId?: string): PiModel => {
    const normalizedProvider = (provider ?? "cloudflare").trim().toLowerCase();
    const trimmedModelId = modelId?.trim();

    if (
      normalizedProvider === "cloudflare" ||
      normalizedProvider === "workers-ai" ||
      normalizedProvider === "cloudflare-workers-ai"
    ) {
      const cfModel = cfAi(trimmedModelId || DEFAULT_FALLBACK_MODEL_ID);
      return { provider: cfModel.provider, id: cfModel.id };
    }

    if (trimmedModelId) {
      const found = models.getModel(normalizedProvider, trimmedModelId);
      if (found) {
        return { provider: found.provider, id: found.id };
      }
    }

    const fallback = cfAi(DEFAULT_FALLBACK_MODEL_ID);
    return { provider: fallback.provider, id: fallback.id };
  };

  return { models, cfAi, resolveModel };
}
