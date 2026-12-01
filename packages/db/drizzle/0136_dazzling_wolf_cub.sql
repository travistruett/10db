DROP TABLE `pass_dirt`;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_id` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_state` text DEFAULT 'gone' NOT NULL;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_ever_ready` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_failed_step` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_problem` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_tried` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `passes` ADD `copy_tail` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `app_port` integer;--> statement-breakpoint
ALTER TABLE `passes` ADD `app_url` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `teardown_command` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `teardown_sha` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_step` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_base` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_candidate` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_attempt` integer;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_wait` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_wait_detail` text;--> statement-breakpoint
ALTER TABLE `passes` ADD `land_retry_at` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `copy_setup_pass_id` text REFERENCES passes(id);