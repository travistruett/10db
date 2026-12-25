import type { BrowserAnswer, BrowserToolInputs, ScreenViewport } from '@10db/contracts';
import type { z } from 'zod';
import type { Clock } from '../clock';
import type { BrowserLaunch, StorageState } from '../pictures';
import type { SignedInPin } from './lane-reach';

/** A file a lane uploads, read and checked by the handler: the driver never opens a path. */
export interface UploadFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Uint8Array;
}

/** One launched browser, driven for one session; every method settles or throws, never hangs. */
export interface LaneDriver {
  open(
    url: string,
    viewport: ScreenViewport | undefined,
    signal: AbortSignal,
    /** What is left of the call's budget when asked; absent, the whole of a navigation's. */
    msLeft?: () => number,
  ): Promise<BrowserAnswer>;
  snapshot(signal: AbortSignal): Promise<BrowserAnswer>;
  act(
    input: z.output<(typeof BrowserToolInputs)['browser_act']>,
    signal: AbortSignal,
  ): Promise<BrowserAnswer>;
  /**
   * The files' bytes, read and checked by the handler (`readUploads`); the driver never opens a path.
   * `via` says what the ref is: the file input itself, or a control that opens a file chooser.
   */
  upload(
    ref: string,
    files: readonly UploadFile[],
    via: z.output<(typeof BrowserToolInputs)['browser_upload']>['via'],
    signal: AbortSignal,
  ): Promise<BrowserAnswer>;
  screenshot(
    fullPage: boolean,
    signal: AbortSignal,
  ): Promise<{
    readonly png: Uint8Array;
    readonly url: string;
    readonly title: string;
    readonly viewport: ScreenViewport;
  }>;
  isConnected(): boolean;
  close(): Promise<void>;
}

/**
 * Launches a driver; its deadlines run on `clock`. A `storageState` seeds the context's cookies and
 * storage, and a `pin` beside it is the one origin the seeded browser may open or request.
 */
export type LaunchLaneDriver = (
  options: BrowserLaunch,
  clock: Clock,
  storageState?: StorageState,
  pin?: SignedInPin | null,
  beforeSeed?: () => Promise<void>,
) => Promise<LaneDriver>;
