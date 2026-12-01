CREATE TABLE `task_picture_composites` (
	`after_id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`before_id` text NOT NULL,
	`route` text NOT NULL,
	`viewport` text NOT NULL,
	`theme` text NOT NULL,
	`sha256` text NOT NULL,
	`stored_path` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`caption` text,
	`also_in` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`after_id`) REFERENCES `task_screens`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`before_id`) REFERENCES `task_screens`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `task_picture_composites_task_idx` ON `task_picture_composites` (`task_id`);--> statement-breakpoint
CREATE INDEX `task_picture_composites_sha_idx` ON `task_picture_composites` (`sha256`);--> statement-breakpoint
ALTER TABLE `task_screens` ADD `full_sha256` text;--> statement-breakpoint
ALTER TABLE `task_screens` ADD `aria_text` text;--> statement-breakpoint
CREATE INDEX `task_screens_full_sha_idx` ON `task_screens` (`full_sha256`);