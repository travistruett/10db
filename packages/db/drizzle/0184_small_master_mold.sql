PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_task_picture_composites` (
	`after_id` text NOT NULL,
	`task_id` text NOT NULL,
	`before_id` text,
	`route` text NOT NULL,
	`viewport` text NOT NULL,
	`theme` text NOT NULL,
	`sha256` text NOT NULL,
	`stored_path` text NOT NULL,
	`format` text DEFAULT 'png' NOT NULL,
	`size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`caption` text,
	`also_in` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`after_id`, `format`),
	FOREIGN KEY (`after_id`) REFERENCES `task_screens`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`before_id`) REFERENCES `task_screens`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_task_picture_composites`("after_id", "task_id", "before_id", "route", "viewport", "theme", "sha256", "stored_path", "format", "size", "width", "height", "caption", "also_in", "created_at") SELECT "after_id", "task_id", "before_id", "route", "viewport", "theme", "sha256", "stored_path", "format", "size", "width", "height", "caption", "also_in", "created_at" FROM `task_picture_composites`;--> statement-breakpoint
DROP TABLE `task_picture_composites`;--> statement-breakpoint
ALTER TABLE `__new_task_picture_composites` RENAME TO `task_picture_composites`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `task_picture_composites_task_idx` ON `task_picture_composites` (`task_id`);--> statement-breakpoint
CREATE INDEX `task_picture_composites_sha_idx` ON `task_picture_composites` (`sha256`);