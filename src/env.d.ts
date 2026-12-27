declare namespace Cloudflare {
  interface Env {
    // cloudflare.config.ts binds these by Worker name, which carries no class types.
    CONVERSATION_AGENT: DurableObjectNamespace<import("./server").ConversationAgent>;
    WINDOW_FOLLOWUP_WORKFLOW: Workflow<
      Parameters<import("./server").WindowFollowupWorkflow["run"]>[0]["payload"]
    >;

    // cloudflare.config.ts declares these for local development only.
    ZERNIO_API_KEY: string;
    ZERNIO_DEFAULT_ACCOUNT_ID: string;
    ZERNIO_WEBHOOK_SECRET: string;
    OPENCODE_API_KEY: string;
    ANTHROPIC_API_KEY: string;
    OPENAI_API_KEY: string;
    GEMINI_API_KEY: string;
  }
}
