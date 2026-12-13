CREATE TABLE `judge_replays` (
	`decision` text NOT NULL,
	`model` text NOT NULL,
	`name` text NOT NULL,
	`ran_at` text NOT NULL,
	`sent` integer NOT NULL,
	`answered` integer NOT NULL,
	`scored` integer NOT NULL,
	`agreed` integer NOT NULL,
	`cost_usd` real NOT NULL,
	`costed` integer NOT NULL,
	`latency_ms` integer NOT NULL,
	PRIMARY KEY(`decision`, `model`)
);
--> statement-breakpoint
ALTER TABLE `judge_calls` ADD `asked` text;--> statement-breakpoint
ALTER TABLE `judge_calls` ADD `subject` text;