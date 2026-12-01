CREATE TABLE `research_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`position` integer NOT NULL,
	`verdict` text NOT NULL,
	`title` text NOT NULL,
	`lenses` text NOT NULL,
	`size` text NOT NULL,
	`confidence` text NOT NULL,
	`what_changed` text NOT NULL,
	`where_it_touches` text NOT NULL,
	`if_you_do` text NOT NULL,
	`if_you_dont` text NOT NULL,
	`next_step` text NOT NULL,
	`evidence_paths` text NOT NULL,
	`project_id` text,
	`sources` text NOT NULL,
	`state` text NOT NULL,
	`task_id` text,
	`decision_id` text,
	`principle_id` text,
	`chat_id` text,
	`reopen_when` text,
	`acted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `research_findings_run_idx` ON `research_findings` (`run_id`,`position`);--> statement-breakpoint
CREATE INDEX `research_findings_task_idx` ON `research_findings` (`task_id`);--> statement-breakpoint
CREATE TABLE `research_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger` text NOT NULL,
	`input` text NOT NULL,
	`project_ids` text NOT NULL,
	`all_projects` integer NOT NULL,
	`target_scope` text NOT NULL,
	`target_project_id` text,
	`account_id` text,
	`state` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`error` text,
	`search_mode` text NOT NULL,
	`conversation_id` text,
	`brief` text,
	`claims` text NOT NULL,
	`set_aside` text NOT NULL,
	`tokens` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`target_project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `research_runs_started_idx` ON `research_runs` (`started_at`);--> statement-breakpoint
CREATE INDEX `research_runs_conversation_idx` ON `research_runs` (`conversation_id`);