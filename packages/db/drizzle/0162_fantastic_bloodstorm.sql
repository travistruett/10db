CREATE TABLE `assumptions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`task_id` text NOT NULL,
	`workstream_id` text NOT NULL,
	`inbox_item_id` text NOT NULL,
	`category` text NOT NULL,
	`topic` text,
	`question` text NOT NULL,
	`options` text NOT NULL,
	`assumed` text,
	`undo` text,
	`outcome` text NOT NULL,
	`answer` text,
	`change_task_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`answered_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workstream_id`) REFERENCES `workstreams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`inbox_item_id`) REFERENCES `inbox_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`change_task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assumptions_inbox_item_idx` ON `assumptions` (`inbox_item_id`);--> statement-breakpoint
CREATE INDEX `assumptions_project_answered_idx` ON `assumptions` (`project_id`,`answered_at`);--> statement-breakpoint
CREATE TABLE `criterion_marks` (
	`task_id` text NOT NULL,
	`criterion` text NOT NULL,
	`verifier` text NOT NULL,
	`phase` text NOT NULL,
	`why` text NOT NULL,
	`by` text NOT NULL,
	`fingerprint` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`task_id`, `criterion`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
