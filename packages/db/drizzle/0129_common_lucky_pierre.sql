ALTER TABLE `review_links` ADD `url` text;--> statement-breakpoint
ALTER TABLE `review_notes` ADD `crop_state` text DEFAULT 'none' NOT NULL;