import {
  APP_URL_VARIABLE,
  GUEST_ID_VARIABLE,
  REVIEW_GENERATION_VARIABLE,
  REVIEW_SHELL_ORIGIN_VARIABLE,
  type PermissionRuleDto,
  type ReviewLinkId,
} from '@10db/contracts';
import type { GateResult, GateRunner } from '../verify';

// The old spec's §5.4 (how a guest command runs): the unslotted gate runner, as the preview's command
// runs, in the generation's worktree. The build gets the project's rules, so its hosts; the start,
// sign-in and teardown get none. Docker follows the link's `guestDocker` alone: no project id is
// passed, so the gate's automatic Docker never turns on. The gate's sandbox reads no `.env*` and
// passes no secret-named variable.

export const GuestPhase = {
  Build: 'build',
  Start: 'start',
  Login: 'login',
  Teardown: 'teardown',
} as const;
export type GuestPhase = (typeof GuestPhase)[keyof typeof GuestPhase];

/** The longest a timer can wait: the start command runs until it is stopped. */
const NO_TIMEOUT_MS = 2 ** 31 - 1;

const TIMEOUT_MS: Readonly<Record<GuestPhase, number>> = {
  [GuestPhase.Build]: 20 * 60_000,
  [GuestPhase.Start]: NO_TIMEOUT_MS,
  [GuestPhase.Login]: 60_000,
  [GuestPhase.Teardown]: 2 * 60_000,
};

export interface GuestRunInput {
  readonly gate: GateRunner;
  readonly phase: GuestPhase;
  readonly command: string;
  /** The generation's worktree: the command's folder, which the gate's sandbox lets it write. */
  readonly worktree: string;
  readonly docker: boolean;
  /** The project's stored rules: only the build is given them. */
  readonly projectRules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  /** The session env; under the sandbox only its allowlisted names reach the command. */
  readonly env: Readonly<Record<string, string>>;
  readonly linkId: ReviewLinkId;
  readonly generation: number;
  /** `https://<label>.<domain>`, which may frame the app. */
  readonly shellOrigin: string;
  /** The loopback port the server listens on; null for the build, which runs before one is picked. */
  readonly port: number | null;
  readonly logPath: string;
  readonly checkouts: readonly string[];
  readonly signal: AbortSignal;
  readonly onSpawn?: (pid: number) => void;
}

/** Runs one guest command through the gate runner, with loopback on: a link needs Allow loopback. */
export function guestRun(input: GuestRunInput): Promise<GateResult> {
  return input.gate.run({
    project: { repoPath: input.worktree, sandboxLoopback: true, sandboxDocker: input.docker },
    command: input.command,
    logPath: input.logPath,
    timeoutMs: TIMEOUT_MS[input.phase],
    env: {
      ...input.env,
      [GUEST_ID_VARIABLE]: input.linkId,
      [REVIEW_GENERATION_VARIABLE]: String(input.generation),
      [REVIEW_SHELL_ORIGIN_VARIABLE]: input.shellOrigin,
      ...(input.port === null
        ? {}
        : { [APP_URL_VARIABLE]: `http://127.0.0.1:${String(input.port)}` }),
    },
    rules: input.phase === GuestPhase.Build ? input.projectRules : [],
    checkouts: input.checkouts,
    signal: input.signal,
    ...(input.onSpawn === undefined ? {} : { onSpawn: input.onSpawn }),
  });
}
