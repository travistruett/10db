CREATE TABLE `interviews` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`state` text NOT NULL,
	`title` text NOT NULL,
	`reason` text NOT NULL,
	`parts` text NOT NULL,
	`basis` text NOT NULL,
	`questions` text,
	`drafts` text,
	`saved` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `interviews_project_idx` ON `interviews` (`project_id`,`state`);