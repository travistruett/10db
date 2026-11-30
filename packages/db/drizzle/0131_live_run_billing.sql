ALTER TABLE `eval_live_runs` ADD `account_id` text;--> statement-breakpoint
ALTER TABLE `eval_live_runs` ADD `spend_mode` text;--> statement-breakpoint
ALTER TABLE `eval_live_runs` ADD `cap_usd` real;--> statement-breakpoint
ALTER TABLE `eval_live_runs` ADD `spent_usd` real;--> statement-breakpoint
ALTER TABLE `eval_live_runs` ADD `capped_at` text;