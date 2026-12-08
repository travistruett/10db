ALTER TABLE `projects` ADD `harnesses` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` DROP COLUMN `provider`;