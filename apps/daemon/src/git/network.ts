import { spawn } from 'node:child_process';
import { daemonGitArgs } from './daemon-config';
import { redactUrls } from './remote-url';
import { networkGitEnv } from './run';

/** How a network call is made: in the login environment, bounded in time, stoppable. */
export interface NetworkCall {
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

export const GitNetworkFailure = {
  Timeout: 'timeout',
  /** The branch moved on the remote (non-fast-forward, fetch first, stale info): a divergence to reconcile. */
  Rejected: 'rejected',
  /** The remote refused the ref for a repository rule or a hook (GH013, a protected branch): not a divergence. */
  Declined: 'declined',
  /** The remote's own server failed (an HTTP 5xx, `fatal error in commit_refs_rules`): not a divergence. */
  ServerError: 'server_error',
  Aborted: 'aborted',
  Failed: 'failed',
} as const;
export type GitNetworkFailure = (typeof GitNetworkFailure)[keyof typeof GitNetworkFailure];

/** What a fetch or push did: how long git ran, and the end of what it printed. */
export interface NetworkRun {
  readonly durationMs: number;
  readonly output: string;
  /** All of git's stdout, only for a call that asked for it with `wholeStdout`. */
  readonly stdout?: string;
}

/** A fetch or push that did not complete; `detail` is git's own message, trimmed. */
export class GitNetworkError extends Error {
  override readonly name = 'GitNetworkError';
  readonly kind: GitNetworkFailure;
  readonly detail: string;
  readonly durationMs: number;
  readonly output: string;
  /** Every URL in it, the command's own included, has its userinfo masked, so no token reaches a log or card. */
  constructor(kind: GitNetworkFailure, args: readonly string[], detail: string, run: NetworkRun) {
    super(redactUrls(`git ${args.join(' ')}: ${kind}${detail ? `: ${detail}` : ''}`));
    this.kind = kind;
    this.detail = redactUrls(detail);
    this.durationMs = run.durationMs;
    this.output = redactUrls(run.output);
  }
}

/** A ref the remote refused with a reason of its own, on a `[remote rejected]` line. */
const REMOTE_REJECTED = /\[remote rejected\]/i;
/** A ref the remote refused because the branch moved: a real divergence, never retried. */
const DIVERGED =
  /non-fast-forward|fetch first|stale info|\(already exists\)|tip of your current branch is behind/i;
/** An HTTP 5xx from the server, as curl and git word it. */
const HTTP_5XX = /returned error: 5\d\d|\bHTTP\/?\s?(?:\d\.\d\s)?5\d\d\b/i;
/** The reason GitHub gives in `[remote rejected] a -> a (reason)` when its own side failed. */
const SERVER_REASON =
  /\[remote rejected\][^\n]*\((?:[^)\n]*(?:fatal error|internal (?:server )?error|server error|unavailable|bad gateway|gateway time-?out|temporar|try again|timed? ?out|failed to (?:update|lock) ref)[^)\n]*)\)/i;

/**
 * What a failed fetch or push was, read from git's stderr. A server-side failure (an HTTP 5xx, or a
 * `remote rejected` whose reason is GitHub's own error) is told apart from a rejection for
 * divergence, since the first is worth retrying and the second needs the builder. Only a
 * non-fast-forward, fetch-first or stale-info refusal is `rejected`; any other `remote rejected`
 * (a hook, a protected branch, a repository rule) is `declined`.
 */
export function failureKind(detail: string): GitNetworkFailure {
  if (DIVERGED.test(detail)) return GitNetworkFailure.Rejected;
  if (HTTP_5XX.test(detail) || SERVER_REASON.test(detail)) return GitNetworkFailure.ServerError;
  return REMOTE_REJECTED.test(detail) ? GitNetworkFailure.Declined : GitNetworkFailure.Failed;
}
/** How much of git's output a run keeps: the end, where git says what went wrong. */
const OUTPUT_TAIL = 2000;
/** How much it reads before redacting; a line cut at the front of this is dropped whole. */
const RAW_TAIL = 64 * 1024;
/** The most stdout a `wholeStdout` call reads; past it the call fails rather than answer in part. */
const WHOLE_STDOUT_LIMIT = 8 * 1024 * 1024;

/** A rolling tail of text that is redacted whole before it is cut to `OUTPUT_TAIL`. */
function tailBuffer() {
  let text = '';
  let cut = false;
  return {
    add(chunk: string): void {
      text += chunk;
      if (text.length > RAW_TAIL) {
        text = text.slice(-RAW_TAIL);
        cut = true;
      }
    },
    /** The redacted end; a first line that was cut part-way, which could hold half a URL, is dropped. */
    read(): string {
      const whole = cut ? text.slice(text.indexOf('\n') + 1) : text;
      return redactUrls(whole).slice(-OUTPUT_TAIL).trim();
    },
  };
}

/**
 * Runs a fetch or push in a process group of its own, with `config` (`-c` arguments) before
 * `DAEMON_GIT_CONFIG`'s. A transport such as ssh may hang or start children of its own; a timeout
 * or an abort kills the group, so nothing git started outlives it, and the call settles only once
 * git has exited.
 */
export function gitNetwork(
  repo: string,
  config: readonly string[],
  args: readonly string[],
  net: NetworkCall,
  at: {
    readonly bin: string;
    readonly env: Readonly<Record<string, string>>;
    /** Also answer git's whole stdout, for a caller that parses it: `output` is only its end. */
    readonly wholeStdout?: boolean;
  },
): Promise<NetworkRun> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(at.bin, ['-C', repo, ...config, ...daemonGitArgs(), ...args], {
      env: networkGitEnv(net.env, at.env),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stderr = tailBuffer();
    const output = tailBuffer();
    let timedOut = false;
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    const elapsed = (): number => Math.round(performance.now() - started);
    child.stdout.on('data', (chunk: Buffer) => {
      output.add(chunk.toString('utf8'));
      if (at.wholeStdout !== true) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes <= WHOLE_STDOUT_LIMIT) stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr.add(text);
      output.add(text);
    });
    const killGroup = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // ESRCH: the group already exited.
      }
    };
    // A real timer on purpose: it bounds a real child process, so the injected clock does not apply.
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, net.timeoutMs);
    if (net.signal?.aborted) killGroup();
    else net.signal?.addEventListener('abort', killGroup, { once: true });
    const settle = (): void => {
      clearTimeout(timer);
      net.signal?.removeEventListener('abort', killGroup);
    };
    child.on('error', (error) => {
      settle();
      reject(
        new GitNetworkError(GitNetworkFailure.Failed, args, error.message, {
          durationMs: elapsed(),
          output: output.read(),
        }),
      );
    });
    child.on('close', (code) => {
      settle();
      const detail = stderr.read();
      const run: NetworkRun = { durationMs: elapsed(), output: output.read() };
      if (net.signal?.aborted)
        reject(new GitNetworkError(GitNetworkFailure.Aborted, args, '', run));
      else if (timedOut)
        reject(
          new GitNetworkError(
            GitNetworkFailure.Timeout,
            args,
            `still running after ${String(Math.round(net.timeoutMs / 1000))} s; stopped with every process it started`,
            run,
          ),
        );
      else if (code === 0 && stdoutBytes > WHOLE_STDOUT_LIMIT)
        reject(
          new GitNetworkError(
            GitNetworkFailure.Failed,
            args,
            `git printed more than ${String(WHOLE_STDOUT_LIMIT)} bytes, too much to read`,
            run,
          ),
        );
      else if (code === 0)
        resolve(
          at.wholeStdout === true
            ? { ...run, stdout: Buffer.concat(stdout).toString('utf8') }
            : run,
        );
      else reject(new GitNetworkError(failureKind(detail), args, detail, run));
    });
  });
}
