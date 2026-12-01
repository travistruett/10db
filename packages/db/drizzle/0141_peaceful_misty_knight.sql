CREATE TABLE `task_attachments` (
	`created_at` text NOT NULL,
	`description` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`media_type` text NOT NULL,
	`name` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`stored_path` text NOT NULL,
	`task_id` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_attachments_task_name_idx` ON `task_attachments` (`task_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `task_attachments_task_sha_idx` ON `task_attachments` (`task_id`,`sha256`);