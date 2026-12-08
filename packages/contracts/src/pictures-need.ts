import { z } from 'zod';
import { JudgeCallId } from './ids';

/** What the judge read a task needs in pictures. */
export const PicturesNeed = {
  None: 'none',
  Pictures: 'pictures',
  PicturesAndGif: 'pictures_and_gif',
} as const;
export type PicturesNeed = (typeof PicturesNeed)[keyof typeof PicturesNeed];

export const PICTURES_NEEDS: readonly PicturesNeed[] = [
  PicturesNeed.None,
  PicturesNeed.Pictures,
  PicturesNeed.PicturesAndGif,
];

/** What each answer says on a card or in a log line; the model's own words never reach either. */
export const PICTURES_NEED_SENTENCE: Readonly<Record<PicturesNeed, string>> = {
  [PicturesNeed.None]: 'No before or recording: the judge read this as work with no page to show.',
  [PicturesNeed.Pictures]: 'A before and an after.',
  [PicturesNeed.PicturesAndGif]: 'A before, an after and a recording of the flow.',
};

/** The app setting `task-pictures:<taskId>` holds this. */
export const StoredPicturesNeed = z.object({
  need: z.enum([PicturesNeed.None, PicturesNeed.Pictures, PicturesNeed.PicturesAndGif]),
  callId: JudgeCallId,
  at: z.string(),
});
export type StoredPicturesNeed = z.infer<typeof StoredPicturesNeed>;
