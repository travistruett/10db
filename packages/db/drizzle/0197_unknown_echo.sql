ALTER TABLE `projects` ADD `builder_checks` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `qa_checklist_items` ADD `note` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `builder_checks` integer DEFAULT false NOT NULL;