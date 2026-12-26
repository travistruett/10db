import type { CommandNotes } from './command-notes';
import { EVALS_NOTES } from './evals';
import { KNOWLEDGE_NOTES } from './knowledge';
import { PROJECTS_NOTES } from './projects';
import { RUNS_NOTES } from './runs';
import { TASKS_NOTES } from './tasks';

export const NOTES: CommandNotes = {
  ...TASKS_NOTES,
  ...RUNS_NOTES,
  ...PROJECTS_NOTES,
  ...EVALS_NOTES,
  ...KNOWLEDGE_NOTES,
};
