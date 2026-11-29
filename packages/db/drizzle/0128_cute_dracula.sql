CREATE TABLE `review_generations` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`number` integer NOT NULL,
	`review_sha` text,
	`kept_sha` text,
	`through_turn` text,
	`state` text NOT NULL,
	`port` integer,
	`host` text,
	`cookies` text DEFAULT '[]' NOT NULL,
	`worktree` text,
	`built_at` text,
	`live_at` text,
	`ended_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `review_links`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`through_turn`) REFERENCES `pass_turns`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_generations_link_number` ON `review_generations` (`link_id`,`number`);--> statement-breakpoint
CREATE TABLE `review_links` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_account_id` text,
	`project_id` text NOT NULL,
	`pass_id` text NOT NULL,
	`task_id` text NOT NULL,
	`route` text NOT NULL,
	`name` text NOT NULL,
	`stakeholder_id` text,
	`label` text NOT NULL,
	`hostname` text NOT NULL,
	`secret_hash` text NOT NULL,
	`epoch` integer DEFAULT 0 NOT NULL,
	`password_set` integer DEFAULT false NOT NULL,
	`mode` text DEFAULT 'builder' NOT NULL,
	`guest_decides` integer DEFAULT false NOT NULL,
	`following` integer DEFAULT true NOT NULL,
	`state` text NOT NULL,
	`failure` text,
	`live_generation` integer,
	`commands` text NOT NULL,
	`adapter` text NOT NULL,
	`triage_acting` integer DEFAULT false NOT NULL,
	`quota_from` text NOT NULL,
	`bytes_used` integer DEFAULT 0 NOT NULL,
	`bytes_run` integer DEFAULT 0 NOT NULL,
	`expires_at` text NOT NULL,
	`ended_at` text,
	`router_told_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`stakeholder_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_links_label_unique` ON `review_links` (`label`);--> statement-breakpoint
CREATE INDEX `review_links_state_idx` ON `review_links` (`state`);--> statement-breakpoint
CREATE TABLE `review_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`link_id` text NOT NULL,
	`send_id` text NOT NULL,
	`generation` integer NOT NULL,
	`route` text NOT NULL,
	`pick` text,
	`text` text NOT NULL,
	`crop_id` text,
	`state` text NOT NULL,
	`routed_to` text,
	`owns` text,
	`triage_step` text,
	`message_id` text,
	`turn_id` text,
	`status_sent_at` text,
	`late` integer DEFAULT false NOT NULL,
	`received_at` text NOT NULL,
	`closed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`link_id`) REFERENCES `review_links`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `review_notes_link_received_idx` ON `review_notes` (`link_id`,`received_at`);--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_build_command` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_start_command` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_teardown_command` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_login_command` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_docker` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_browser_hosts` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `guest_adapter` text;