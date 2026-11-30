CREATE TABLE `handoff_crossings` (
	`workstream_id` text NOT NULL,
	`line` integer NOT NULL,
	`session_id` text NOT NULL,
	`crossed_at` text NOT NULL,
	`calls` integer NOT NULL,
	`uncached_input_tokens` integer NOT NULL,
	`cache_write_tokens` integer NOT NULL,
	`cache_read_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`workstream_id`, `line`),
	FOREIGN KEY (`workstream_id`) REFERENCES `workstreams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `handoffs` ADD `cause` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `cache_write_tokens` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `calls` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `peak_context_tokens` integer;--> statement-breakpoint
ALTER TABLE `sessions` ADD `keep_reason` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `reorient_calls` integer;--> statement-breakpoint
ALTER TABLE `workstreams` ADD `handoff_arm` text;