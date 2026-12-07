-- A project chooses its harness per account now, so an account's settings no longer carry one.
UPDATE `accounts` SET `settings` = json_remove(`settings`, '$.harness') WHERE json_type(`settings`, '$.harness') IS NOT NULL;
