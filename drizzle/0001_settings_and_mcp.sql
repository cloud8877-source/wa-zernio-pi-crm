CREATE TABLE `workspace_secrets` (
	`key_name` text PRIMARY KEY NOT NULL,
	`cipher_text` text NOT NULL,
	`masked_preview` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `agent_profiles` ADD `operating_mode` text DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_profiles` ADD `test_phones_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_profiles` ADD `handover_message` text DEFAULT 'Thanks for your message! A team member will reply to you here shortly.' NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_profiles` ADD `quiet_hours` integer DEFAULT 12 NOT NULL;