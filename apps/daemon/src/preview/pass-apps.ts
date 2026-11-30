import type { AppUrl, PassId } from '@10db/contracts';

// The seam between a pass's copy and the app that runs in it (a pass runs in its own copy, spec §5).

/** How a pass's app came up: answering at `appUrl` (null: the project shows no app), or why not. */
export type PassAppUp =
  | { readonly up: true; readonly appUrl: AppUrl | null }
  | {
      readonly up: false;
      /** The served app came up but its pages need a stack, or the repository shows one. */
      readonly stack: boolean;
      readonly problem: string;
      readonly tried: readonly string[];
      readonly tail: string;
    };

export interface PassApps {
  /** Starts the pass's app when it isn't running and waits until it is healthy or fails; `appUrl` null: no app. */
  ensure(passId: PassId, signal: AbortSignal): Promise<PassAppUp>;
  restart(passId: PassId): Promise<void>;
  stop(passId: PassId): Promise<void>;
  /** The pass's app address while it answers. */
  address(passId: PassId): AppUrl | null;
}
