DROP INDEX `batches_ci_fix_idx`;--> statement-breakpoint
ALTER TABLE `batches` ADD `ci_fix_kind` text;--> statement-breakpoint
CREATE UNIQUE INDEX `batches_ci_fix_idx` ON `batches` (`ci_fix_of`,`ci_fix_head`,`ci_fix_kind`) WHERE ci_fix_of IS NOT NULL AND ci_fix_head IS NOT NULL;