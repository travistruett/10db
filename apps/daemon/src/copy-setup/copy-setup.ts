import type { PassId } from '@10db/contracts';

// The seam between a pass's copy and the session that works out how to start a stack project's app in it.

export interface CopySetupStart {
  readonly failure: { readonly problem: string; readonly tail: string } | null;
}

export type CopySetupOutcome =
  | { readonly kind: 'saved' }
  | { readonly kind: 'cannot'; readonly problem: string; readonly tried: readonly string[] }
  | { readonly kind: 'stopped' };

export interface CopySetup {
  run(passId: PassId, start: CopySetupStart, signal: AbortSignal): Promise<CopySetupOutcome>;
}
