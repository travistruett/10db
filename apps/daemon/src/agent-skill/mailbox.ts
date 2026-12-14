import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  SkillMailboxFile,
  SkillMailboxId,
  SkillMailboxRequest,
  type SkillMailboxResponse,
} from '@10db/contracts';
import type { Logger } from '../log';

/** A file left this long (a request never answered, an answer never collected) is swept. */
const STALE_MS = 5 * 60_000;

/** The origin a mailbox request is put on; the path is appended to it as text, never resolved against it. */
const ORIGIN = 'http://127.0.0.1';

export interface SkillMailbox {
  /** The folder's real path, named in `daemon.json`. */
  readonly dir: string;
  close(): Promise<void>;
}

/** Thrown for an entry that is not a regular file the daemon may read: a link, a folder, a pipe. */
class NotARegularFile extends Error {
  override readonly name = 'NotARegularFile';
}

/**
 * Reads a file in the mailbox without following a link at its name, and only when it is a regular file: an agent
 * that can write the folder must not get the daemon to read anything else.
 */
function readOwnFile(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new NotARegularFile(path);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeAtomically(path: string, content: string): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, path);
}

/**
 * The 10db-task skill's file mailbox: a private folder in the daemon's temp dir, where a session whose sandbox
 * blocks the daemon's port (Codex's workspace-write) can still write. Each request is answered by `handle`, the
 * API's own fetch, so its guards and the skill's token decide exactly as they do over TCP.
 */
export function openSkillMailbox(deps: {
  readonly tmpRoot: string;
  readonly handle: (request: Request) => Promise<Response>;
  readonly logger: Logger;
  readonly now?: () => number;
}): SkillMailbox {
  const now = deps.now ?? Date.now;
  // mkdtemp makes a folder with a fresh name, so nobody can have placed it, or a link at it, first.
  const dir = mkdtempSync(join(realpathSync(deps.tmpRoot), '10db-skill-'));
  chmodSync(dir, 0o700);
  const inFlight = new Set<string>();
  let closed = false;

  const remove = (name: string): void => {
    rmSync(join(dir, name), { force: true });
  };

  const respond = (id: string, answer: SkillMailboxResponse): void => {
    if (closed) return;
    writeAtomically(join(dir, `${id}${SkillMailboxFile.Response}`), JSON.stringify(answer));
  };

  const refuse = (id: string, message: string): void => {
    respond(id, {
      status: 400,
      body: Buffer.from(JSON.stringify({ error: 'mailbox', message })).toString('base64'),
    });
  };

  const answer = async (id: string): Promise<void> => {
    const requestPath = join(dir, `${id}${SkillMailboxFile.Request}`);
    const bodyPath = join(dir, `${id}${SkillMailboxFile.Body}`);
    let raw: Buffer;
    try {
      raw = readOwnFile(requestPath);
    } catch (error) {
      // A link or a non-file is removed unanswered; the name it points at is never opened.
      remove(`${id}${SkillMailboxFile.Request}`);
      remove(`${id}${SkillMailboxFile.Body}`);
      deps.logger.warn({ err: error, id }, 'skill mailbox: request is not a regular file');
      return;
    }
    remove(`${id}${SkillMailboxFile.Request}`);
    let request: SkillMailboxRequest;
    try {
      request = SkillMailboxRequest.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      remove(`${id}${SkillMailboxFile.Body}`);
      refuse(id, 'The mailbox request is not one the skill writes.');
      return;
    }
    let body: Buffer | null = null;
    if (request.hasBody) {
      try {
        body = readOwnFile(bodyPath);
      } catch {
        remove(`${id}${SkillMailboxFile.Body}`);
        refuse(id, 'The mailbox request names a body that is not a regular file.');
        return;
      }
      remove(`${id}${SkillMailboxFile.Body}`);
    }
    const url = new URL(`${ORIGIN}${request.path}`);
    if (url.origin !== ORIGIN) {
      refuse(id, 'The mailbox request names a path that leaves the API.');
      return;
    }
    let response: Response;
    try {
      response = await deps.handle(
        new Request(url, {
          method: request.method,
          headers: request.headers,
          ...(body === null ? {} : { body: new Uint8Array(body) }),
        }),
      );
    } catch (error) {
      deps.logger.warn({ err: error, id }, 'skill mailbox: request failed');
      refuse(id, 'The mailbox request could not be read as HTTP.');
      return;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    respond(id, { status: response.status, body: bytes.toString('base64') });
  };

  const sweep = (): void => {
    if (closed) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    const cutoff = now() - STALE_MS;
    for (const name of names) {
      if (name.endsWith(SkillMailboxFile.Request)) {
        const id = name.slice(0, -SkillMailboxFile.Request.length);
        if (SkillMailboxId.safeParse(id).success && !inFlight.has(id)) {
          inFlight.add(id);
          void answer(id)
            .catch((error: unknown) => {
              deps.logger.warn({ err: error, id }, 'skill mailbox: could not answer');
            })
            .finally(() => inFlight.delete(id));
          continue;
        }
      }
      const found = lstatSync(join(dir, name), { throwIfNoEntry: false });
      if (found !== undefined && found.mtimeMs < cutoff) remove(name);
    }
  };

  const watcher: FSWatcher = watch(dir, () => {
    sweep();
  });
  watcher.on('error', (error) => {
    deps.logger.warn({ err: error }, 'skill mailbox: watcher failed');
  });
  sweep();

  return {
    dir,
    async close() {
      if (closed) return;
      closed = true;
      watcher.close();
      // An agent can fill the folder, so it goes off the main thread.
      await rm(dir, { recursive: true, force: true });
    },
  };
}
