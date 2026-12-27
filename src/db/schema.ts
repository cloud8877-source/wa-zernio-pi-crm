import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// All timestamps are epoch milliseconds.

export const webhookEvents = sqliteTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  eventType: text("event_type").notNull(),
  accountId: text("account_id"),
  receivedAt: integer("received_at").notNull(),
});

export const agentProfiles = sqliteTable("agent_profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  systemPrompt: text("system_prompt").notNull(),
  primaryProvider: text("primary_provider").notNull().default("opencode-go"),
  primaryModel: text("primary_model").notNull().default("kimi-k3"),
  fallbackProvider: text("fallback_provider").notNull().default("cloudflare"),
  fallbackModel: text("fallback_model").notNull().default("@cf/zai-org/glm-4.7-flash"),
  debounceMs: integer("debounce_ms").notNull().default(2500),
  ragNamespace: text("rag_namespace").notNull().default("default"),
  isPublished: integer("is_published", { mode: "boolean" }).notNull().default(false),
  /**
   * `test` replies only to `testPhonesJson`; `off` replies to nobody. Drizzle fills in this default
   * itself. Migration 0001 still says 'live' for raw SQL inserts, because SQLite can only change a
   * column default by rebuilding the table. `drizzle-kit generate` will propose that rebuild.
   */
  operatingMode: text("operating_mode", { enum: ["off", "test", "live"] })
    .notNull()
    .default("off"),
  testPhonesJson: text("test_phones_json").notNull().default("[]"),
  handoverMessage: text("handover_message")
    .notNull()
    .default("Thanks for your message! A team member will reply to you here shortly."),
  quietHours: integer("quiet_hours").notNull().default(12),
  updatedAt: integer("updated_at").notNull(),
});

/** Credentials saved from the UI or MCP, encrypted by `server/settings-crypto.ts`. */
export const workspaceSecrets = sqliteTable("workspace_secrets", {
  keyName: text("key_name").primaryKey(),
  /** AES-256-GCM as `<ivHex>:<cipherHex>`. */
  cipherText: text("cipher_text").notNull(),
  maskedPreview: text("masked_preview").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const contacts = sqliteTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    zernioAccountId: text("zernio_account_id").notNull(),
    waPhone: text("wa_phone").notNull(),
    displayName: text("display_name"),
    company: text("company"),
    email: text("email"),
    tagsJson: text("tags_json").notNull().default("[]"),
    leadScore: integer("lead_score").notNull().default(0),
    notes: text("notes"),
    lastInboundAt: integer("last_inbound_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [uniqueIndex("idx_contacts_account_phone").on(t.zernioAccountId, t.waPhone)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => contacts.id),
    zernioAccountId: text("zernio_account_id").notNull(),
    status: text("status", { enum: ["open", "pending_human", "resolved"] })
      .notNull()
      .default("open"),
    aiPaused: integer("ai_paused", { mode: "boolean" }).notNull().default(false),
    pausedReason: text("paused_reason"),
    windowExpiringFlag: integer("window_expiring_flag", { mode: "boolean" })
      .notNull()
      .default(false),
    activeProvider: text("active_provider").notNull().default("opencode-go"),
    activeModel: text("active_model").notNull().default("kimi-k3"),
    unreadCount: integer("unread_count").notNull().default(0),
    lastMessagePreview: text("last_message_preview"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("idx_conversations_status_updated").on(t.status, t.updatedAt)],
);

export const deals = sqliteTable(
  "deals",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => contacts.id),
    conversationId: text("conversation_id").references(() => conversations.id),
    title: text("title").notNull(),
    stage: text("stage", { enum: ["new", "qualified", "proposal", "won", "lost"] })
      .notNull()
      .default("new"),
    valueMinor: integer("value_minor").notNull().default(0),
    currency: text("currency").notNull().default("MYR"),
    notes: text("notes"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("idx_deals_stage").on(t.stage)],
);

export const messagesIndex = sqliteTable(
  "messages_index",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id),
    direction: text("direction", { enum: ["in", "out_ai", "out_human", "sandbox"] }).notNull(),
    messageType: text("message_type").notNull(),
    bodyPreview: text("body_preview"),
    compiledPayloadJson: text("compiled_payload_json"),
    r2MediaKey: text("r2_media_key"),
    deliveryStatus: text("delivery_status", {
      enum: ["queued", "sent", "delivered", "read", "failed"],
    })
      .notNull()
      .default("sent"),
    modelUsed: text("model_used"),
    costUsd: real("cost_usd"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_messages_conv_created").on(t.conversationId, t.createdAt)],
);

export const kbDocuments = sqliteTable("kb_documents", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  r2Key: text("r2_key").notNull(),
  namespace: text("namespace").notNull().default("default"),
  chunkCount: integer("chunk_count").notNull().default(0),
  status: text("status", { enum: ["queued", "ready", "failed"] })
    .notNull()
    .default("queued"),
  errorMessage: text("error_message"),
  createdAt: integer("created_at").notNull(),
});

/** Chunk text kept in D1 so retrieval works offline, without Vectorize. */
export const kbChunks = sqliteTable(
  "kb_chunks",
  {
    /** `${docId}:${chunkIdx}` */
    id: text("id").primaryKey(),
    docId: text("doc_id")
      .notNull()
      .references(() => kbDocuments.id, { onDelete: "cascade" }),
    namespace: text("namespace").notNull().default("default"),
    chunkIdx: integer("chunk_idx").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("idx_kb_chunks_namespace_doc").on(t.namespace, t.docId)],
);
