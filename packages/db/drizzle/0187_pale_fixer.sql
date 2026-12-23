ALTER TABLE `chats` ADD `parent_chat_id` text REFERENCES chats(id);--> statement-breakpoint
ALTER TABLE `chats` ADD `parent_knows` text;--> statement-breakpoint
ALTER TABLE `chats` ADD `parent_seq` integer;--> statement-breakpoint
CREATE INDEX `chats_parent_idx` ON `chats` (`parent_chat_id`);