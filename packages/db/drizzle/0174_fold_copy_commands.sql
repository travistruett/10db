-- A project keeps one start command and one dev login. Where it had a copy variant too, both go into
-- one command that reads TENDB_COPY_ID, as `foldCommands` (packages/contracts) writes it. Each is run
-- by its own `sh -c`, with its single quotes escaped, so neither can end the branch around it.
-- A project whose copies ran an app keeps running one. Read before the start command is folded.
UPDATE `projects` SET `copies_run_app` = 1 WHERE `copy_app_command` IS NOT NULL;--> statement-breakpoint
UPDATE `projects` SET `app_start_command` = CASE
    WHEN `app_start_command` IS NULL THEN
      '# 10db: only a copy runs this' || char(10) ||
      'if [ -n "${TENDB_COPY_ID:-}" ]; then' || char(10) ||
      '  sh -c ''' || replace(`copy_app_command`, '''', '''\''''') || '''' || char(10) ||
      'fi'
    ELSE
      'if [ -n "${TENDB_COPY_ID:-}" ]; then' || char(10) ||
      '  sh -c ''' || replace(`copy_app_command`, '''', '''\''''') || '''' || char(10) ||
      'else' || char(10) ||
      '  sh -c ''' || replace(`app_start_command`, '''', '''\''''') || '''' || char(10) ||
      'fi'
  END
  WHERE `copy_app_command` IS NOT NULL AND `copy_app_command` IS NOT `app_start_command`;--> statement-breakpoint
UPDATE `projects` SET `dev_login_command` = CASE
    WHEN `dev_login_command` IS NULL THEN
      '# 10db: only a copy runs this' || char(10) ||
      'if [ -n "${TENDB_COPY_ID:-}" ]; then' || char(10) ||
      '  sh -c ''' || replace(`copy_dev_login_command`, '''', '''\''''') || '''' || char(10) ||
      'fi'
    ELSE
      'if [ -n "${TENDB_COPY_ID:-}" ]; then' || char(10) ||
      '  sh -c ''' || replace(`copy_dev_login_command`, '''', '''\''''') || '''' || char(10) ||
      'else' || char(10) ||
      '  sh -c ''' || replace(`dev_login_command`, '''', '''\''''') || '''' || char(10) ||
      'fi'
  END
  WHERE `copy_dev_login_command` IS NOT NULL AND `copy_dev_login_command` IS NOT `dev_login_command`;
