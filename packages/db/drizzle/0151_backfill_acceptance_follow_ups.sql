-- Custom SQL migration file, put your code below! --
-- Stores the link the acceptance follow-ups were recognised by until now: a task filed from an acceptance check
-- says so in its description, ending with its source's id. Re-runnable and read-only on tasks.
INSERT OR IGNORE INTO `acceptance_follow_ups` (`task_id`, `source_task_id`, `created_at`)
SELECT `id`, `follow_up_of_task_id`, `created_at`
FROM `tasks`
WHERE `follow_up_of_task_id` IS NOT NULL
  AND `description` LIKE '%Sent back from the acceptance check of the task %'
  AND substr(`description`, -(length(`follow_up_of_task_id`) + 3)) = '(' || `follow_up_of_task_id` || ').';
