import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ContainerEngineError, engineCall } from './engine-call';
import {
  inspectPath,
  LIST_TIMEOUT_MS,
  socketEngine,
  type ContainerEngine,
  type ListedContainer,
} from './lane-containers';
import { singleQuoted } from './posix-quote';

/**
 * What a gate with the project's Docker switch on started inside containers. Killing the gate's
 * process group ends a `docker compose exec` client, never the command it started in the container:
 * that keeps running beside the next gate. So the `docker` (and `docker-compose`) first on the gate's
 * PATH runs the real one with `-e TENDB_GATE_RUN=<run id>` after its `exec` or `run`, and when the
 * gate ends, the daemon asks each engine to TERM, then after a grace period KILL, every process in a
 * running container that carries that variable, and to stop a container whose own env carries it (one
 * the gate ran). Containers stay up, and a process without the run's mark is never signalled.
 */

/** The variable each command a gate starts in a container carries, set to the gate run's id. */
export const GATE_RUN_ENV = 'TENDB_GATE_RUN';

/** The programs on a gate's PATH that start commands in containers. */
const DOCKER_PROGRAMS = ['docker', 'docker-compose'] as const;

/** The words that start a command in a container, after which the mark goes. */
const STARTING_WORDS = ['exec', 'run'] as const;
/** The words that group subcommands, after which a starting word may still come. */
const GROUP_WORDS = ['compose', 'container'] as const;

export interface MarkingShimInput {
  readonly runId: string;
  /** A file the shim creates when it marks a command, so a gate that started nothing costs nothing. */
  readonly marker: string;
  /** The PATH the real programs are found on: the gate's own, without the shim's directory. */
  readonly searchPath: string;
}

/**
 * The shim's text: it adds the mark after the first `exec` or `run` in a subcommand's place (after
 * `docker`, `compose` or `container`, and global options and their values) and runs the real program.
 * Any other command passes through untouched.
 */
export function markingShim(program: string, input: MarkingShimInput): string {
  const mark = singleQuoted(`${GATE_RUN_ENV}=${input.runId}`);
  return [
    '#!/bin/sh',
    `real=$(PATH=${singleQuoted(input.searchPath)}; command -v ${program}) || real=`,
    'if [ -z "$real" ]; then',
    `  printf '%s\\n' ${singleQuoted(`${program}: command not found`)} >&2`,
    '  exit 127',
    'fi',
    'done=',
    'value=',
    'for arg do',
    '  shift',
    '  set -- "$@" "$arg"',
    '  [ -n "$done" ] && continue',
    '  case $arg in',
    '    -*=*) value= ;;',
    '    -*) value=1 ;;',
    `    ${GROUP_WORDS.join('|')}) value= ;;`,
    `    ${STARTING_WORDS.join('|')})`,
    `      set -- "$@" -e ${mark}`,
    `      : > ${singleQuoted(input.marker)}`,
    '      done=1 ;;',
    '    *) if [ -n "$value" ]; then value=; else done=1; fi ;;',
    '  esac',
    'done',
    'exec "$real" "$@"',
    '',
  ].join('\n');
}

/** Writes the marking `docker` and `docker-compose` into `binDir`, first on the gate's PATH. */
export function writeMarkingShims(binDir: string, input: MarkingShimInput): void {
  for (const program of DOCKER_PROGRAMS) {
    const shim = join(binDir, program);
    writeFileSync(shim, markingShim(program, input));
    chmodSync(shim, 0o755);
  }
}

/** What a sweep needs to know of one running container. */
export interface ContainerMarks {
  /** Its own env, as the engine was given it. */
  readonly env: readonly string[];
  /** The commands started in it with `exec` the engine still tracks, running or lately ended. */
  readonly execIds: readonly string[];
}

/** The engine, as the end of a gate reaches it. */
export interface GateContainerEngine {
  list: ContainerEngine['list'];
  /** One container's env and exec ids; null when it is gone. */
  marks(container: ListedContainer): Promise<ContainerMarks | null>;
  stop: ContainerEngine['stop'];
  /** Runs `argv` as root in `container` and gives what it printed; throws when it fails. */
  run(container: ListedContainer, argv: readonly string[]): Promise<string>;
}

const InspectSchema = z.object({
  Config: z.object({ Env: z.array(z.string()).nullish() }).nullish(),
  ExecIDs: z.array(z.string()).nullish(),
});
const ExecCreatedSchema = z.object({ Id: z.string().min(1) });
const ExecStateSchema = z.object({ Running: z.boolean(), ExitCode: z.number().nullish() });

/** How long one command 10db runs in a container may take. */
const RUN_TIMEOUT_MS = 15_000;
const STDOUT = 1;
const STDERR = 2;
const FRAME_HEADER_BYTES = 8;

/**
 * The engine's attached stream of a command run without a TTY, split by stream: frames of one byte
 * naming the stream, three empty bytes, a big-endian length and that many bytes. A short last frame
 * is kept as far as it goes.
 */
export function demuxExecStream(bytes: Buffer): { stdout: string; stderr: string } {
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let at = 0;
  while (at + FRAME_HEADER_BYTES <= bytes.length) {
    const stream = bytes.readUInt8(at);
    const size = bytes.readUInt32BE(at + 4);
    const body = bytes.subarray(at + FRAME_HEADER_BYTES, at + FRAME_HEADER_BYTES + size);
    if (stream === STDOUT) out.push(body);
    else if (stream === STDERR) err.push(body);
    at += FRAME_HEADER_BYTES + size;
  }
  return {
    stdout: Buffer.concat(out).toString('utf8'),
    stderr: Buffer.concat(err).toString('utf8'),
  };
}

const parsed = <T>(schema: z.ZodType<T>, bytes: Buffer): T =>
  // The engine's JSON is parsed by `schema`.
  schema.parse(JSON.parse(bytes.toString('utf8')) as unknown);

/** The engine behind `sockets`, the gate profile's own (`dockerAccess`). */
export function socketGateEngine(sockets: readonly string[]): GateContainerEngine {
  const engine = socketEngine(sockets);
  return {
    list: () => engine.list(),
    stop: (container) => engine.stop(container),
    async marks(container) {
      const { status, bytes } = await engineCall(
        container.socket,
        'GET',
        inspectPath(container.id),
        LIST_TIMEOUT_MS,
      );
      if (status === 404) return null;
      if (status !== 200) throw new ContainerEngineError(`inspect answered ${String(status)}`);
      const body = parsed(InspectSchema, bytes);
      return { env: body.Config?.Env ?? [], execIds: body.ExecIDs ?? [] };
    },
    async run(container, argv) {
      const created = await engineCall(
        container.socket,
        'POST',
        `/containers/${encodeURIComponent(container.id)}/exec`,
        RUN_TIMEOUT_MS,
        { Cmd: argv, User: '0', AttachStdout: true, AttachStderr: true, Tty: false },
      );
      if (created.status !== 201)
        throw new ContainerEngineError(`exec answered ${String(created.status)}`);
      const id = encodeURIComponent(parsed(ExecCreatedSchema, created.bytes).Id);
      const started = await engineCall(
        container.socket,
        'POST',
        `/exec/${id}/start`,
        RUN_TIMEOUT_MS,
        { Detach: false, Tty: false },
      );
      if (started.status !== 200)
        throw new ContainerEngineError(`exec start answered ${String(started.status)}`);
      const { stdout, stderr } = demuxExecStream(started.bytes);
      const state = await engineCall(container.socket, 'GET', `/exec/${id}/json`, LIST_TIMEOUT_MS);
      if (state.status !== 200)
        throw new ContainerEngineError(`exec inspect answered ${String(state.status)}`);
      const exit = parsed(ExecStateSchema, state.bytes);
      if (exit.Running || exit.ExitCode !== 0)
        throw new ContainerEngineError(
          `the command in the container ended ${exit.Running ? 'late' : `with ${String(exit.ExitCode)}`}${stderr === '' ? '' : `: ${stderr.trim()}`}`,
        );
      return stdout;
    },
  };
}

export const ContainerSignal = { Term: 'TERM', Kill: 'KILL' } as const;
export type ContainerSignal = (typeof ContainerSignal)[keyof typeof ContainerSignal];

/**
 * Signals every process in the container whose env holds the mark, but its pid 1 and itself, and
 * prints `<pid> <command line>` for each. `/proc/<pid>/environ` is NUL-separated; a process that
 * has gone, or whose env can't be read, is passed over.
 */
const SIGNAL_SCRIPT = [
  'sig=$1; mark=$2',
  'for d in /proc/[0-9]*; do',
  '  p=${d#/proc/}',
  '  [ "$p" = 1 ] && continue',
  '  [ "$p" = "$$" ] && continue',
  '  if tr "\\000" "\\n" < "$d/environ" 2>/dev/null | grep -qxF "$mark"; then',
  '    cmd=$(tr "\\000" " " < "$d/cmdline" 2>/dev/null)',
  '    kill -s "$sig" "$p" 2>/dev/null && printf "%s %s\\n" "$p" "$cmd"',
  '  fi',
  'done',
  'exit 0',
].join('\n');

/** The argv that signals the run's processes in a container. */
export function signalArgv(signal: ContainerSignal, runId: string): string[] {
  return ['sh', '-c', SIGNAL_SCRIPT, 'sh', signal, `${GATE_RUN_ENV}=${runId}`];
}

/** One process a sweep signalled. */
export interface SignalledProcess {
  readonly container: string;
  readonly pid: number;
  readonly command: string;
  readonly signal: ContainerSignal;
}

/** The `<pid> <command line>` lines the signal script printed. */
export function parseSignalled(
  stdout: string,
  container: string,
  signal: ContainerSignal,
): SignalledProcess[] {
  const found: SignalledProcess[] = [];
  for (const line of stdout.split('\n')) {
    const match = /^(\d+) ?(.*)$/.exec(line);
    if (match === null) continue;
    found.push({
      container,
      pid: Number(match[1]),
      command: (match[2] ?? '').trim(),
      signal,
    });
  }
  return found;
}

/** What the end of a gate did in the project's containers. */
export interface GateContainerWork {
  readonly runId: string;
  /** Containers the gate itself ran, stopped (never removed). */
  readonly stoppedContainers: readonly string[];
  /** Processes the gate started in running containers, with the signal each was sent. */
  readonly signalled: readonly SignalledProcess[];
  /** What it could not list, inspect, stop or signal. */
  readonly failures: readonly { readonly what: string; readonly error: unknown }[];
}

/** How long the run's processes get between TERM and KILL. */
export const CONTAINER_GRACE_MS = 5_000;

export interface GateContainerSweepOptions {
  readonly graceMs?: number;
  /** Waits `ms`; a real timer by default, since it bounds real processes. */
  readonly wait?: (ms: number) => Promise<void>;
}

const realWait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const nameOf = (container: ListedContainer): string =>
  (container.names[0] ?? container.id).replace(/^\//, '');

/**
 * Stops what the gate run `runId` started in the engine's running containers: a container whose
 * own env holds the mark is stopped; in any other container with exec'd commands, the processes
 * holding the mark get TERM, and those still there after the grace period get KILL. Never rejects.
 */
export async function stopGateContainerWork(
  engine: GateContainerEngine,
  runId: string,
  options: GateContainerSweepOptions = {},
): Promise<GateContainerWork> {
  const mark = `${GATE_RUN_ENV}=${runId}`;
  const failures: { what: string; error: unknown }[] = [];
  const done = (stoppedContainers: string[], signalled: SignalledProcess[]): GateContainerWork => ({
    runId,
    stoppedContainers,
    signalled,
    failures,
  });
  let listing: Awaited<ReturnType<GateContainerEngine['list']>>;
  try {
    listing = await engine.list();
  } catch (error) {
    failures.push({ what: 'the engine', error });
    return done([], []);
  }
  failures.push(...listing.failed.map((f) => ({ what: f.socket, error: f.error })));
  const own: ListedContainer[] = [];
  const execd: ListedContainer[] = [];
  for (const container of listing.containers) {
    try {
      const marks = await engine.marks(container);
      if (marks === null) continue;
      if (marks.env.includes(mark)) own.push(container);
      else if (marks.execIds.length > 0) execd.push(container);
    } catch (error) {
      failures.push({ what: nameOf(container), error });
    }
  }
  const stoppedContainers: string[] = [];
  for (const container of own) {
    try {
      await engine.stop(container);
      stoppedContainers.push(nameOf(container));
    } catch (error) {
      failures.push({ what: nameOf(container), error });
    }
  }
  const signalled: SignalledProcess[] = [];
  const signalIn = async (
    containers: readonly ListedContainer[],
    signal: ContainerSignal,
  ): Promise<ListedContainer[]> => {
    const hit: ListedContainer[] = [];
    for (const container of containers) {
      try {
        const out = await engine.run(container, signalArgv(signal, runId));
        const found = parseSignalled(out, nameOf(container), signal);
        signalled.push(...found);
        if (found.length > 0) hit.push(container);
      } catch (error) {
        failures.push({ what: nameOf(container), error });
      }
    }
    return hit;
  };
  const termed = await signalIn(execd, ContainerSignal.Term);
  if (termed.length > 0) {
    await (options.wait ?? realWait)(options.graceMs ?? CONTAINER_GRACE_MS);
    await signalIn(termed, ContainerSignal.Kill);
  }
  return done(stoppedContainers, signalled);
}
