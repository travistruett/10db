ALTER TABLE `projects` ADD `auto_start` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `auto_start_per_day` integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE `workstreams` ADD `pulled_at` text;