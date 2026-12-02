CREATE TABLE `qa_checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`goal_id` text,
	`task_id` text NOT NULL,
	`workstream_id` text NOT NULL,
	`step` text NOT NULL,
	`created_at` text NOT NULL,
	`done_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`workstream_id`) REFERENCES `workstreams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `qa_checklist_items_step_idx` ON `qa_checklist_items` (`workstream_id`,`step`);--> statement-breakpoint
CREATE INDEX `qa_checklist_items_list_idx` ON `qa_checklist_items` (`project_id`,`goal_id`);--> statement-breakpoint
CREATE TABLE `unproven_follow_ups` (
	`source_workstream_id` text PRIMARY KEY NOT NULL,
	`task_id` text,
	`round` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`source_workstream_id`) REFERENCES `workstreams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `workstreams` ADD `loop` integer DEFAULT false NOT NULL;