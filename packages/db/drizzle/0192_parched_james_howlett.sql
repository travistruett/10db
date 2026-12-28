ALTER TABLE `chats` ADD `about_card_id` text REFERENCES inbox_items(id);--> statement-breakpoint
CREATE INDEX `chats_about_card_idx` ON `chats` (`about_card_id`);