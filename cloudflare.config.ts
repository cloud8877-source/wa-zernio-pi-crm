import { bindings, defineConfig, exports, triggers } from "cf/config";

/**
 * Local development only loads .dev.vars keys that are declared here, but a
 * declared secret blocks deploys until it is set. So these are declared for
 * `cf dev` alone. Deploys keep any that are already set on the Worker.
 */
const optionalSecrets = {
  ZERNIO_API_KEY: bindings.secret(),
  ZERNIO_DEFAULT_ACCOUNT_ID: bindings.secret(),
  ZERNIO_WEBHOOK_SECRET: bindings.secret(),
  OPENCODE_API_KEY: bindings.secret(),
  ANTHROPIC_API_KEY: bindings.secret(),
  OPENAI_API_KEY: bindings.secret(),
  GEMINI_API_KEY: bindings.secret(),
};

// DB.id and CACHE_KV.id are placeholders. Replace both before the first deploy.
export default defineConfig(({ mode }) => ({
  worker: {
    name: "wa-zernio-pi-crm",
    compatibilityDate: "2026-12-24",
    compatibilityFlags: [
      "nodejs_compat",
    ],
    entrypoint: "src/server.ts",
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    triggers: [
      triggers.queue({
        deadLetterQueue: "wa-inbound-dlq",
        maxBatchSize: 10,
        maxRetries: 3,
        name: "wa-inbound",
      }),
      triggers.queue({
        maxBatchSize: 5,
        maxRetries: 3,
        name: "kb-ingest",
      }),
    ],
    env: {
      DB: bindings.d1({
        name: "wa-crm-db",
        id: "00000000-0000-4000-8000-000000000000",
      }),
      CACHE_KV: bindings.kv({
        id: "00000000000000000000000000000000",
      }),
      MEDIA_BUCKET: bindings.r2({
        name: "wa-crm-media",
      }),
      KB_INDEX: bindings.vectorize({
        name: "wa-crm-kb",
      }),
      WA_INBOUND_QUEUE: bindings.queue({
        name: "wa-inbound",
      }),
      KB_INGEST_QUEUE: bindings.queue({
        name: "kb-ingest",
      }),
      CONVERSATION_AGENT: bindings.durableObject({
        worker: "wa-zernio-pi-crm",
        exportName: "ConversationAgent",
      }),
      WINDOW_FOLLOWUP_WORKFLOW: bindings.workflow({
        name: "window-followup-workflow",
        worker: "wa-zernio-pi-crm",
        exportName: "WindowFollowupWorkflow",
      }),
      AI: bindings.ai({}),
      // Must be set on the first deploy.
      ADMIN_PASSCODE: bindings.secret(),
      PUBLIC_APP_URL: bindings.secret(),
      ...(mode === "development" ? optionalSecrets : {}),
    },
    exports: {
      ConversationAgent: exports.durableObject({
        storage: "sqlite",
      }),
      WindowFollowupWorkflow: exports.workflow({
        name: "window-followup-workflow",
      }),
    },
  },
}));
