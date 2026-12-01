ALTER TABLE `projects` ADD `generated_paths` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `regenerate_command` text;