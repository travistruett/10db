CREATE TABLE `research_topics` (
	`id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`name` text NOT NULL,
	`objective` text NOT NULL,
	`projects` text NOT NULL,
	`measures` text NOT NULL,
	`reads` text NOT NULL,
	`exclusions` text NOT NULL,
	`sources` text NOT NULL,
	`rhythm` text,
	`account_id` text,
	`cap_tokens` integer,
	`tell_me` text,
	`next_due_at` text,
	`chat_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `research_topics_due_idx` ON `research_topics` (`state`,`next_due_at`);--> statement-breakpoint
ALTER TABLE `research_runs` ADD `topic_id` text REFERENCES research_topics(id);--> statement-breakpoint
CREATE INDEX `research_runs_topic_idx` ON `research_runs` (`topic_id`,`started_at`);