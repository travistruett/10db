-- Automatic install is off unless the builder turns it on. An install already in use that made no
-- choice installed by itself, so it keeps doing so; a fresh database has no rows here and takes the
-- default, and a stored choice is left as it is.
INSERT OR IGNORE INTO `app_settings` (`key`, `value`, `updated_at`)
SELECT 'self_update.enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM `projects`) OR EXISTS (SELECT 1 FROM `events`);
