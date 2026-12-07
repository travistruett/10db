DROP INDEX `batches_ci_fix_idx`;--> statement-breakpoint
CREATE INDEX `batches_ci_fix_idx` ON `batches` (`ci_fix_of`,`ci_fix_head`) WHERE ci_fix_of IS NOT NULL AND ci_fix_head IS NOT NULL;