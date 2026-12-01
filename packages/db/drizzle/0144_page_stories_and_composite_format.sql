ALTER TABLE `task_page_reports` ADD `story` text;--> statement-breakpoint
ALTER TABLE `task_page_reports` ADD `story_at` text;--> statement-breakpoint
ALTER TABLE `task_page_reports` ADD `rehearsal` text;--> statement-breakpoint
ALTER TABLE `task_picture_composites` ADD `format` text DEFAULT 'png' NOT NULL;