ALTER TABLE `projects` DROP COLUMN `guest_build_command`;--> statement-breakpoint
ALTER TABLE `projects` DROP COLUMN `guest_start_command`;--> statement-breakpoint
ALTER TABLE `projects` DROP COLUMN `guest_teardown_command`;--> statement-breakpoint
ALTER TABLE `projects` DROP COLUMN `guest_login_command`;--> statement-breakpoint
ALTER TABLE `projects` DROP COLUMN `guest_docker`;--> statement-breakpoint
ALTER TABLE `review_generations` DROP COLUMN `port`;--> statement-breakpoint
ALTER TABLE `review_generations` DROP COLUMN `host`;--> statement-breakpoint
ALTER TABLE `review_generations` DROP COLUMN `cookies`;--> statement-breakpoint
ALTER TABLE `review_generations` DROP COLUMN `worktree`;