CREATE TABLE `pull_request_copies` (
	`batch_id` text PRIMARY KEY NOT NULL,
	`copy_id` text NOT NULL,
	`copy_name` text NOT NULL,
	`teardown_command` text NOT NULL,
	`teardown_sha` text,
	`retired_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE cascade
);
