CREATE TABLE `agent_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`system_prompt` text NOT NULL,
	`primary_provider` text DEFAULT 'opencode-go' NOT NULL,
	`primary_model` text DEFAULT 'kimi-k3' NOT NULL,
	`fallback_provider` text DEFAULT 'cloudflare' NOT NULL,
	`fallback_model` text DEFAULT '@cf/zai-org/glm-4.7-flash' NOT NULL,
	`debounce_ms` integer DEFAULT 2500 NOT NULL,
	`rag_namespace` text DEFAULT 'default' NOT NULL,
	`is_published` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`zernio_account_id` text NOT NULL,
	`wa_phone` text NOT NULL,
	`display_name` text,
	`company` text,
	`email` text,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`lead_score` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`last_inbound_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_contacts_account_phone` ON `contacts` (`zernio_account_id`,`wa_phone`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`zernio_account_id` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`ai_paused` integer DEFAULT false NOT NULL,
	`paused_reason` text,
	`window_expiring_flag` integer DEFAULT false NOT NULL,
	`active_provider` text DEFAULT 'opencode-go' NOT NULL,
	`active_model` text DEFAULT 'kimi-k3' NOT NULL,
	`unread_count` integer DEFAULT 0 NOT NULL,
	`last_message_preview` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_conversations_status_updated` ON `conversations` (`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `deals` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text NOT NULL,
	`conversation_id` text,
	`title` text NOT NULL,
	`stage` text DEFAULT 'new' NOT NULL,
	`value_minor` integer DEFAULT 0 NOT NULL,
	`currency` text DEFAULT 'MYR' NOT NULL,
	`notes` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_deals_stage` ON `deals` (`stage`);--> statement-breakpoint
CREATE TABLE `kb_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`doc_id` text NOT NULL,
	`namespace` text DEFAULT 'default' NOT NULL,
	`chunk_idx` integer NOT NULL,
	`title` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `kb_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_kb_chunks_namespace_doc` ON `kb_chunks` (`namespace`,`doc_id`);--> statement-breakpoint
CREATE TABLE `kb_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`r2_key` text NOT NULL,
	`namespace` text DEFAULT 'default' NOT NULL,
	`chunk_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`error_message` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `messages_index` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`direction` text NOT NULL,
	`message_type` text NOT NULL,
	`body_preview` text,
	`compiled_payload_json` text,
	`r2_media_key` text,
	`delivery_status` text DEFAULT 'sent' NOT NULL,
	`model_used` text,
	`cost_usd` real,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_messages_conv_created` ON `messages_index` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`event_id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`account_id` text,
	`received_at` integer NOT NULL
);
