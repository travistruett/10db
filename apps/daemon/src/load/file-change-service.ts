import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BuilderOwns, Urgency } from '@10db/contracts';
import { hasCardByFoldKey, listOpenByFoldKeyPrefix, listProjects, type DbReader } from '@10db/db';
import type { Clock, Timer } from '../clock';
import { CardTier, decidedByBuilder, WHOLE_BODY, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { gigabytes } from './card';
import { projectForMachineCard } from './card-project';

const run = promisify(execFile);

/** How often the service is looked at. It grows over hours, and its card closes at the first look after a restart. */
export const LOOK_EVERY_MS = 5 * 60_000;

/** How long one `ps` may take. */
const READ_LIMIT_MS = 8_000;

/**
 * The resident memory that marks a runaway. A healthy service uses tens of megabytes. CPU is not the
 * test, since a burst of real file changes also keeps it busy.
 */
export const RUNAWAY_BYTES = 1_000_000_000;

const FOLD_PREFIX = 'file-change-service-runaway:';
const RESOLVED = 'macOS’s file-change service was restarted';

/** The one process that tells every app on the Mac which files changed. */
export interface FileChangeService {
  readonly pid: number;
  /** When it started, as `ps` words it: with the pid, it tells one run of the service from the next. */
  readonly startedAt: string;
  readonly rssBytes: number;
}

/** A line of `ps -Ao pid=,rss=,lstart=,comm=` for fseventsd; lstart is five words, such as `Sat Dec  5 03:40:33 2026`. */
const SERVICE_LINE = /^\s*(\d+)\s+(\d+)\s+((?:\S+\s+){4}\d{4})\s+(?:\S.*\/)?fseventsd\s*$/m;

/** Reads the service from `ps -Ao pid=,rss=,lstart=,comm=`; null when it is not listed. */
export function parseFileChangeService(output: string): FileChangeService | null {
  const [, pid, rss, startedAt] = SERVICE_LINE.exec(output) ?? [];
  if (pid === undefined || rss === undefined || startedAt === undefined) return null;
  return {
    pid: Number(pid),
    startedAt: startedAt.replace(/\s+/g, ' '),
    rssBytes: Number(rss) * 1024,
  };
}

/** The service now, from `ps`. The locale and time zone are fixed so its start always reads the same. */
export async function systemFileChangeService(): Promise<FileChangeService | null> {
  const { stdout } = await run('/bin/ps', ['-Ao', 'pid=,rss=,lstart=,comm='], {
    env: { LC_ALL: 'C', TZ: 'UTC', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    maxBuffer: 32 * 1024 * 1024,
    timeout: READ_LIMIT_MS,
    killSignal: 'SIGKILL',
  });
  return parseFileChangeService(stdout);
}

export interface FileChangeServiceWatch {
  start(): void;
  stop(): void;
}

/**
 * Tells the builder when macOS's file-change service has run away: it holds gigabytes and a core until it is
 * restarted, which only an administrator can do. Each run of the service gets one card, so a dismissed card
 * stays dismissed across daemon restarts. The card closes once another run has taken its place, never because
 * its memory fell: memory pressure can push a runaway's pages out while it is still stuck.
 */
export function createFileChangeServiceWatch(opts: {
  read(): Promise<FileChangeService | null>;
  readonly clock: Clock;
  readonly db: DbReader;
  readonly inbox: Pick<InboxService, 'flag' | 'resolve'>;
  readonly logger: Logger;
}): FileChangeServiceWatch {
  let timer: Timer | null = null;
  let running = false;

  function raise(service: FileChangeService, foldKey: string): void {
    if (listProjects(opts.db).some((p) => hasCardByFoldKey(opts.db, p.id, foldKey))) return;
    const projectId = projectForMachineCard(opts.db);
    if (projectId === null) return;
    const size = gigabytes(service.rssBytes);
    opts.logger.warn({ ...service }, 'the file-change service has run away');
    opts.inbox.flag({
      projectId,
      workstreamId: null,
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'the service was restarted (load/file-change-service)' },
      decision: decidedByBuilder(BuilderOwns.YourHands),
      title: 'macOS’s file-change service is stuck and slowing your Mac',
      brief: {
        happened: `fseventsd, which tells apps when files change, is using ${size} GB of memory. It normally needs well under 0.1 GB.`,
        yours: 'It belongs to macOS, so restarting it takes your password or a restart of the Mac.',
        did: ['Read its size from the process list, and changed nothing.'],
        ifLeft:
          'It can keep growing and keep a CPU core busy, so new work waits more often. Restarting is the only fix.',
      },
      body: [
        'Restart your Mac, or run this in Terminal:',
        '```\nsudo killall fseventsd\n```',
        'macOS starts it again by itself. Apps that watch files, 10db included, may need reopening afterwards; a restart of the Mac avoids that. This card closes itself a few minutes after the service restarts.',
      ].join('\n\n'),
      // The command is the point of the card, so it is not folded under Details.
      detail: { [WHOLE_BODY]: true },
      foldKey,
    });
  }

  async function look(): Promise<void> {
    const service = await opts.read();
    // A look that ends after stop() touches nothing: the inbox and the database may be closed.
    if (!running || service === null) return;
    const foldKey = `${FOLD_PREFIX}${String(service.pid)}:${service.startedAt}`;
    for (const card of listOpenByFoldKeyPrefix(opts.db, FOLD_PREFIX))
      if (card.foldKey !== foldKey) opts.inbox.resolve(card.id, RESOLVED);
    if (service.rssBytes >= RUNAWAY_BYTES) raise(service, foldKey);
  }

  function loop(): void {
    void look()
      .catch((error: unknown) => {
        opts.logger.error(
          { err: error instanceof Error ? error.message : String(error) },
          'could not look at the file-change service',
        );
      })
      .finally(() => {
        if (running) timer = opts.clock.setTimeout(loop, LOOK_EVERY_MS);
      });
  }

  return {
    start() {
      if (running) return;
      running = true;
      loop();
    },
    stop() {
      running = false;
      timer?.cancel();
      timer = null;
    },
  };
}
