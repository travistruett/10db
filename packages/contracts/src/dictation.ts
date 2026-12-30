import { z } from 'zod';

/** The most text one tidy-up takes: ten minutes of speech is far under it. */
const DICTATION_TEXT_MAX = 20_000;

/** `POST /projects/:projectId/dictation/tidy`: dictated text, and whether to ask the account's model to tidy it. */
export const DictationTidyInput = z.strictObject({
  text: z.string().min(1).max(DICTATION_TEXT_MAX),
  tidy: z.boolean(),
});
export type DictationTidyInput = z.infer<typeof DictationTidyInput>;

export const DictationTidyDto = z.object({
  /** The text with the project's words spelled as the project spells them. */
  words: z.string(),
  /** The model's version of `words`; null when none was asked for, came back or passed the check. */
  tidied: z.string().nullable(),
});
export type DictationTidyDto = z.infer<typeof DictationTidyDto>;
