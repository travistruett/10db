CREATE TABLE `task_picture_verdicts` (
	`task_id` text PRIMARY KEY NOT NULL,
	`after_id` text NOT NULL,
	`routes` text NOT NULL,
	`computed_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `ready_selector` text;--> statement-breakpoint
ALTER TABLE `task_screens` ADD `settled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `task_screens` ADD `settle_reason` text;--> statement-breakpoint
ALTER TABLE `task_screens` ADD `page_time` text;--> statement-breakpoint
ALTER TABLE `task_screens` ADD `motion_cells` text DEFAULT '[]' NOT NULL;