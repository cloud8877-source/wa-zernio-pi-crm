export interface SupportedModelOption {
  provider: string;
  modelId: string;
  label: string;
}

export const SUPPORTED_MODEL_OPTIONS: readonly SupportedModelOption[] = [
  { provider: "opencode-go", modelId: "kimi-k3", label: "OpenCode Go · Kimi K3" },
  { provider: "opencode-go", modelId: "glm-5.3", label: "OpenCode Go · GLM 5.3" },
  {
    provider: "opencode-go",
    modelId: "deepseek-v4.1-flash",
    label: "OpenCode Go · DeepSeek V4.1 Flash",
  },
  { provider: "anthropic", modelId: "claude-sonnet-5-6", label: "Anthropic · Claude Sonnet 5.6" },
  { provider: "openai", modelId: "gpt-4o-mini", label: "OpenAI · GPT-4o Mini" },
  { provider: "google", modelId: "gemini-pro-latest", label: "Google Gemini · Gemini Pro" },
  {
    provider: "cloudflare",
    modelId: "@cf/zai-org/glm-4.7-flash",
    label: "Workers AI · GLM 4.7 Flash (Built-in / Fallback)",
  },
] as const;
