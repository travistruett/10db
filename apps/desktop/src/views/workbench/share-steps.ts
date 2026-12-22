import { ReviewLinkProgress } from '@10db/contracts';

export const ShareStepState = {
  Done: 'done',
  Running: 'running',
  Waiting: 'waiting',
  Failed: 'failed',
} as const;
export type ShareStepState = (typeof ShareStepState)[keyof typeof ShareStepState];

export interface ShareStep {
  readonly progress: ReviewLinkProgress;
  readonly label: string;
  readonly state: ShareStepState;
}

const ORDER = [
  ReviewLinkProgress.Copying,
  ReviewLinkProgress.Starting,
  ReviewLinkProgress.Checking,
] as const;

function labelOf(progress: ReviewLinkProgress, name: string): string {
  switch (progress) {
    case ReviewLinkProgress.Copying:
      return `Making ${name}'s copy`;
    case ReviewLinkProgress.Starting:
      return 'Starting the app in it';
    case ReviewLinkProgress.Checking:
      return `Checking ${name} can reach it from outside`;
  }
}

/**
 * The three steps of a link being made: those before `at` are done and `at` is running, or failed once the
 * link has failed there. Without a daemon answer `at` is the first.
 */
export function shareSteps(name: string, at: ReviewLinkProgress, failed: boolean): ShareStep[] {
  const index = ORDER.indexOf(at);
  return ORDER.map((progress, i) => ({
    progress,
    label: labelOf(progress, name),
    state:
      i < index
        ? ShareStepState.Done
        : i === index
          ? failed
            ? ShareStepState.Failed
            : ShareStepState.Running
          : ShareStepState.Waiting,
  }));
}
