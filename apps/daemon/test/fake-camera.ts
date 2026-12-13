import type {
  BrowserStatus,
  DrawInput,
  PageCamera,
  ShootInput,
  StoryInput,
  StoryPlay,
  Shot,
  ShotOutcome,
  StorageState,
} from '../src/pictures';
import { pngImage, pngOfSize } from './png';

// The browser for pictures is a child process 10db does not own: daemon tests take pictures with this.

/** The browser, faked: answers each shot with the page's current bytes, or as told. */
export class FakeCamera implements PageCamera {
  readonly shots: ShootInput[] = [];
  readonly stories: StoryInput[] = [];
  /** What a story answers; absent, every step is ok and a replay gets two 800x500 frames, real PNGs the GIF encoder can read. */
  story: ((input: StoryInput) => StoryPlay) | null = null;
  /** The browser's state as each shot was asked. */
  readonly shotWhile: string[] = [];
  readonly drawn: DrawInput[] = [];
  readonly signIns: string[] = [];
  /** Told of each shot as it is asked, before it is answered. */
  onShoot: ((input: ShootInput) => void) | null = null;
  /** The app's look: changes the bytes a clean shot answers. */
  version = 1;
  /** Outcomes to answer, in order, before answering clean. */
  outcomes: (ShotOutcome | 'camera_failed')[] = [];
  /** What an `overlay` answer says the dev server's error overlay shows. */
  overlayText = 'Failed to compile';
  private browser: BrowserStatus = { state: 'ready', problem: null };
  private held: { release: () => void } | null = null;
  private holdNext = false;

  /** The next shot waits until the answer is released. */
  hold(): void {
    this.holdNext = true;
  }
  release(): void {
    this.held?.release();
    this.held = null;
  }
  get holding(): boolean {
    return this.held !== null;
  }
  /** The browser's build was refused, saying why. */
  refuse(problem: string): void {
    this.browser = { state: 'refused', problem };
  }
  fetching(): () => void {
    let done: (ok: boolean) => void = () => undefined;
    const ready = new Promise<boolean>((resolve) => {
      done = resolve;
    });
    this.browser = { state: 'fetching', problem: null, ready };
    return () => {
      this.browser = { state: 'ready', problem: null };
      done(true);
    };
  }

  playStory(input: StoryInput): Promise<StoryPlay> {
    this.stories.push(input);
    if (this.story !== null) return Promise.resolve(this.story(input));
    const steps = input.steps.map((_, i) => ({
      step: i + 1,
      ok: true,
      landed: input.route,
      why: null,
    }));
    const frames = input.frames
      ? [
          { png: pngImage(800, 500, this.version), caption: 'Result' },
          { png: pngImage(800, 500, this.version + 1), caption: input.steps[0]?.caption ?? '' },
        ]
      : [];
    return Promise.resolve({
      ok: true,
      steps,
      frames,
      why: null,
      elsewhere: false,
      cameraFailed: false,
    });
  }

  async shoot(input: ShootInput): Promise<Shot> {
    this.shots.push(input);
    this.shotWhile.push(this.browser.state);
    this.onShoot?.(input);
    if (this.holdNext) {
      this.holdNext = false;
      await new Promise<void>((resolve, reject) => {
        this.held = { release: resolve };
        input.signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    }
    const next = this.outcomes.shift() ?? 'clean';
    // The browser itself failed the load (refused, past its deadline, stuck), not the app.
    const cameraFailed = next === 'camera_failed';
    const outcome = cameraFailed ? 'failed' : next;
    const png =
      outcome === 'clean' || outcome === 'overlay'
        ? pngOfSize(input.viewport.width, input.viewport.height, this.version)
        : null;
    return {
      outcome,
      png,
      width: input.viewport.width,
      height: input.viewport.height,
      landedUrl: `${input.appUrl}${input.route}`,
      overlayText: outcome === 'overlay' ? this.overlayText : null,
      reason: cameraFailed
        ? 'the page did not settle within 60 s'
        : outcome === 'failed'
          ? 'HTTP 500'
          : outcome === 'no_answer'
            ? 'the app did not answer'
            : null,
      cameraFailed,
      settled: !cameraFailed && outcome !== 'failed' && outcome !== 'no_answer',
      settleReason: null,
      motionCells: [],
      fullPng: null,
      ariaText: null,
      liveBoxes: [],
    };
  }
  /** An element cropped: a small PNG. */
  crop(): Promise<{ png: Uint8Array | null; reason: string | null }> {
    return Promise.resolve({ png: pngOfSize(320, 120, this.version), reason: null });
  }
  /** A mock-up drawn: always clean, sized as asked. */
  drawHtml(input: DrawInput): Promise<Shot> {
    this.drawn.push(input);
    return Promise.resolve({
      outcome: 'clean',
      png: pngOfSize(input.viewport.width, input.viewport.height, 2),
      width: input.viewport.width,
      height: input.viewport.height,
      landedUrl: null,
      overlayText: null,
      reason: null,
      cameraFailed: false,
      settled: true,
      settleReason: null,
      motionCells: [],
      fullPng: null,
      ariaText: null,
      liveBoxes: [],
    });
  }
  /** What a sign-in leads to; no cookie by default. */
  signInState: StorageState = { cookies: [], origins: [] };
  signIn(input: { url: string }): Promise<never> {
    this.signIns.push(input.url);
    return Promise.resolve(this.signInState as never);
  }
  status(): BrowserStatus {
    return this.browser;
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}
