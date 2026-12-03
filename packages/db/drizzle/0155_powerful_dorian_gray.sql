CREATE TABLE `base_gate_verdicts` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`gate_command` text NOT NULL,
	`commit_sha` text NOT NULL,
	`committed_at` text NOT NULL,
	`verdict` text NOT NULL,
	`keys` text NOT NULL,
	`source` text NOT NULL,
	`evidence_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `base_gate_verdicts_line_idx` ON `base_gate_verdicts` (`project_id`,`gate_command`,`committed_at`);--> statement-breakpoint
CREATE TABLE `gate_failure_runs` (
	`workstream_id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`gate_command` text NOT NULL,
	`task_id` text NOT NULL,
	`batch_id` text,
	`base_branch` text NOT NULL,
	`base` text NOT NULL,
	`head` text NOT NULL,
	`keys` text NOT NULL,
	`evidence_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workstream_id`) REFERENCES `workstreams`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`evidence_id`) REFERENCES `evidence`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `gate_failure_runs_line_idx` ON `gate_failure_runs` (`project_id`,`gate_command`,`base_branch`);