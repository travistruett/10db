import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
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
  ATTACHMENT_MAX_BYTES,
  SkillMailboxFile,
  SkillMailboxId,
  SkillMailboxRequest,
  skillMailboxSigningText,
  type SkillMailboxResponse,
} from '@10db/contracts';
import type { Logger } from '../log';
import { SYSTEM_TEMP_ROOTS } from '../sandbox';

/**
 * A file left this long (a request never answered, an answer never collected) is swept, and a request signed
 * longer ago than this, or further ahead, is not taken as the skill's.
 */
const STALE_MS = 5 * 60_000;

/** The origin a mailbox request is put on; the path is appended to it as text, never resolved against it. */
const ORIGIN = 'http://127.0.0.1';

/** A request file holds a method, a path and a few headers; anything bigger is not the skill's. */
const REQUEST_MAX_BYTES = 64 * 1024;

export interface SkillMailbox {
  /** The folder's real path, named in `daemon.json`. */
  readonly dir: string;
  close(): Promise<void>;
}

/** Thrown for an entry that is not a regular file of the mailbox's own: a link, a hard link, a folder, a pipe. */
class NotARegularFile extends Error {
  override readonly name = 'NotARegularFile';
}

/** Thrown for a file bigger than the mailbox reads. */
class MailboxFileTooLarge extends Error {
  override readonly name = 'MailboxFileTooLarge';
}

/** Thrown when the daemon's temp dir is one every lane writes: 10db makes nothing there. */
class SharedTempRootError extends Error {
  override readonly name = 'SharedTempRootError';
}

/**
 * Reads a file in the mailbox without following a link at its name, only when it is a regular file with this one
 * name, and only up to `maxBytes`: an agent that can write the folder must not get the daemon to read anything
 * else, or more than a request holds.
 */
function readOwnFile(path: string, maxBytes: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const found = fstatSync(fd);
    if (!found.isFile() || found.nlink !== 1) throw new NotARegularFile(path);
    if (found.size > maxBytes) throw new MailboxFileTooLarge(path);
    // Read to the size just checked, so a file that grows meanwhile is still bounded.
    const buffer = Buffer.alloc(found.size);
    let read = 0;
    while (read < buffer.length) {
      const count = readSync(fd, buffer, read, buffer.length - read, read);
      if (count === 0) break;
      read += count;
    }
    return buffer.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

/**
 * Puts a whole file at `path` in one step. An agent can write the folder, so the content is staged at a name it
 * can't guess, which `wx` never opens through a link or over a file already there; the rename then replaces
 * whatever lies at `path`, a link itself included.
 */
function writeAtomically(path: string, content: string): void {
  const staging = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  const fd = openSync(staging, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, content);
    } finally {
      closeSync(fd);
    }
    renameSync(staging, path);
  } catch (error) {
    try {
      rmSync(staging, { force: true });
    } catch {
      // The first error is the one to report.
    }
    throw error;
  }
}

/**
 * The 10db-task skill's file mailbox: a private folder in the daemon's temp dir, where a session whose sandbox
 * blocks the daemon's port (Codex's workspace-write) can still write. Each request is answered by `handle`, the
 * API's own fetch, so its guards decide exactly as they do over TCP.
 *
 * Other processes of this user can read the folder, so a request never holds the skill's token. It holds a
 * signature made with the token, good once; the mailbox adds the token to a request whose signature holds, and
 * passes any other on without one, for the API to refuse.
 */
export function openSkillMailbox(deps: {
  readonly tmpRoot: string;
  /** The skill's token: the key of a request's signature, and the credential a signed request runs with. */
  readonly token: string;
  readonly handle: (request: Request) => Promise<Response>;
  readonly logger: Logger;
  readonly now?: () => number;
}): SkillMailbox {
  const now = deps.now ?? Date.now;
  const root = realpathSync(deps.tmpRoot);
  if (SYSTEM_TEMP_ROOTS.includes(root)) throw new SharedTempRootError(root);
  // mkdtemp makes a folder with a fresh name, so nobody can have placed it, or a link at it, first.
  const dir = mkdtempSync(join(root, '10db-skill-'));
  chmodSync(dir, 0o700);
  const inFlight = new Set<string>();
  /** The ids whose signature was taken, with when each was signed: a second request with one is a replay. */
  const taken = new Map<string, number>();
  /** Names being removed off the main thread, or that could not be; one is neither answered nor logged twice. */
  const stuck = new Set<string>();
  let closed = false;

  /**
   * Removes an entry, and says whether it is gone now. Never throws: an agent chooses what lies here. What is not
   * a plain file (a folder an agent made) is removed off the main thread, and left alone until that is done.
   */
  const remove = (name: string): boolean => {
    try {
      rmSync(join(dir, name), { force: true });
      return true;
    } catch {
      stuck.add(name);
      void rm(join(dir, name), { recursive: true, force: true }).then(
        () => stuck.delete(name),
        (error: unknown) => {
          deps.logger.warn({ err: error, name }, 'skill mailbox: could not remove an entry');
        },
      );
      return false;
    }
  };

  const respond = (id: string, answer: SkillMailboxResponse): void => {
    if (closed) return;
    writeAtomically(join(dir, `${id}${SkillMailboxFile.Response}`), JSON.stringify(answer));
  };

  const refuse = (id: string, message: string, status = 400): void => {
    respond(id, {
      status,
      body: Buffer.from(JSON.stringify({ error: 'mailbox', message })).toString('base64'),
    });
  };

  /** Whether the skill signed this request, now and for the first time. */
  const signedOnce = (id: string, request: SkillMailboxRequest, body: Buffer | null): boolean => {
    if (Math.abs(now() - request.sentAt) > STALE_MS || taken.has(id)) return false;
    const expected = createHmac('sha256', deps.token)
      .update(
        skillMailboxSigningText({
          id,
          sentAt: request.sentAt,
          method: request.method,
          path: request.path,
          headers: request.headers,
          bodySha256: body === null ? '' : createHash('sha256').update(body).digest('hex'),
        }),
      )
      .digest();
    const given = Buffer.from(request.signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    taken.set(id, request.sentAt);
    return true;
  };

  const answer = async (id: string): Promise<void> => {
    const requestName = `${id}${SkillMailboxFile.Request}`;
    const bodyName = `${id}${SkillMailboxFile.Body}`;
    let raw: Buffer;
    try {
      raw = readOwnFile(join(dir, requestName), REQUEST_MAX_BYTES);
    } catch (error) {
      // A link, a non-file or an oversized file is removed unanswered; the name a link points at is never opened.
      remove(requestName);
      remove(bodyName);
      deps.logger.warn({ err: error, id }, 'skill mailbox: request is not a file the skill writes');
      return;
    }
    // A request that stays would be answered again on the next event.
    if (!remove(requestName)) return;
    let request: SkillMailboxRequest;
    try {
      request = SkillMailboxRequest.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      remove(bodyName);
      refuse(id, 'The mailbox request is not one the skill writes.');
      return;
    }
    let body: Buffer | null = null;
    if (request.hasBody) {
      try {
        body = readOwnFile(join(dir, bodyName), ATTACHMENT_MAX_BYTES);
      } catch (error) {
        remove(bodyName);
        if (error instanceof MailboxFileTooLarge)
          refuse(id, 'The mailbox request has a body bigger than 10db takes.', 413);
        else refuse(id, 'The mailbox request names a body that is not a regular file.');
        return;
      }
      remove(bodyName);
    }
    let response: Response;
    try {
      const url = new URL(`${ORIGIN}${request.path}`);
      if (url.origin !== ORIGIN) {
        refuse(id, 'The mailbox request names a path that leaves the API.');
        return;
      }
      const headers = new Headers(request.headers);
      // The only credential a mailbox request runs with is the one its signature earns.
      headers.delete('authorization');
      if (signedOnce(id, request, body)) headers.set('authorization', `Bearer ${deps.token}`);
      response = await deps.handle(
        new Request(url, {
          method: request.method,
          headers,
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

  /** Answers each waiting request and removes what is stale. Never throws: it runs in the watcher's callback. */
  const sweep = (): void => {
    if (closed) return;
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    const cutoff = now() - STALE_MS;
    for (const [id, sentAt] of taken) if (sentAt < cutoff) taken.delete(id);
    for (const name of names) {
      if (stuck.has(name)) continue;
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
      try {
        const found = lstatSync(join(dir, name), { throwIfNoEntry: false });
        if (found !== undefined && found.mtimeMs < cutoff) remove(name);
      } catch (error) {
        deps.logger.warn({ err: error, name }, 'skill mailbox: could not look at an entry');
      }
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
