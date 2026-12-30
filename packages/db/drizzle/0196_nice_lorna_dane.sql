ALTER TABLE `chats` ADD `context_limit` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `conversations` ADD `raised_window` integer;