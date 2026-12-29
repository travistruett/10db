CREATE TABLE `friction_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`fingerprint` text NOT NULL,
	`text` text NOT NULL,
	`count` integer NOT NULL,
	`last_seen_at` text NOT NULL,
	`reviewed_at` text,
	`verdict` text,
	`task_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `friction_entries_fingerprint_idx` ON `friction_entries` (`project_id`,`fingerprint`);