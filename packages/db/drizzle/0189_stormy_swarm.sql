ALTER TABLE `chats` ADD `about_task_id` text REFERENCES tasks(id);--> statement-breakpoint
CREATE INDEX `chats_about_task_idx` ON `chats` (`about_task_id`);