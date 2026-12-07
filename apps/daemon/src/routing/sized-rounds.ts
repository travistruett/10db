import { Rigor } from '@10db/contracts';
import { z } from 'zod';

/** The app setting holding the default review rounds 10db sized from its own runs. */
export const SIZED_ROUNDS_SETTING_KEY = 'review_rounds.sized';

/** The most review rounds a rigor can allow, as the playbook's contract caps them. */
export const MOST_REVIEW_ROUNDS = 3;

/** The default review rounds sized for a rigor; one it does not name keeps 10db's shipped default. */
export const SizedRounds = z.partialRecord(z.enum(Rigor), z.int().min(0).max(MOST_REVIEW_ROUNDS));
export type SizedRounds = z.infer<typeof SizedRounds>;
