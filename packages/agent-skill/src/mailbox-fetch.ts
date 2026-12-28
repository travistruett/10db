import { createHash, createHmac, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  SkillMailboxFile,
  SkillMailboxResponse,
  skillMailboxSigningText,
  type SkillMailboxRequest,
} from '@10db/contracts';
import { parseJson } from './read-json';

/** How long a request may sit unread before the daemon counts as gone; it reads each one as it lands. */
const PICKUP_MS = 5_000;
/** How long an answer may take once the daemon has read the request; the daemon sweeps the folder after this. */
const ANSWER_MS = 5 * 60_000;
const FIRST_POLL_MS = 25;
const LAST_POLL_MS = 200;

/** The mailbox couldn't be written at all: the session's sandbox keeps it out of the folder. */
export class MailboxNotWritableError extends Error {
  override readonly name = 'MailboxNotWritableError';
}

/** The request never reached the daemon. */
export class MailboxNoAnswerError extends Error {
  override readonly name = 'MailboxNoAnswerError';
}

/** The daemon read the request, so the call may have run, and no answer it wrote can be read. */
export class MailboxMayHaveRunError extends Error {
  override readonly name = 'MailboxMayHaveRunError';
}

export interface MailboxCall {
  readonly method: string;
  readonly path: string;
  /** Every header but `authorization`: the token signs the request and is never written to the folder. */
  readonly headers: Record<string, string>;
  /** The body: a file on disk, copied into the mailbox, or its content. */
  readonly body:
    | { readonly file: string }
    | { readonly text: string }
    | { readonly bytes: Uint8Array<ArrayBuffer> }
    | null;
}

export interface MailboxClock {
  readonly now: () => number;
  readonly wait: (ms: number) => Promise<void>;
}

const realClock: MailboxClock = {
  now: Date.now,
  wait: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
};

const NOT_WRITABLE = new Set(['EPERM', 'EACCES', 'EROFS']);

function codeOf(error: unknown): string | null {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;
}

/**
 * One call through the daemon's file mailbox, for a sandbox that blocks its port but lets the session write its
 * temp dir. The body is copied in, never named by path, so the daemon reads only what is in its own folder.
 *
 * Other processes of this user can read that folder, so `token` is never written there: it keys a signature over
 * this one request and its id, which the daemon takes once.
 */
export async function sendThroughMailbox(
  dir: string,
  token: string,
  call: MailboxCall,
  clock: MailboxClock = realClock,
): Promise<Response> {
  const id = randomBytes(16).toString('hex');
  const at = (suffix: string): string => join(dir, `${id}${suffix}`);
  const requestPath = at(SkillMailboxFile.Request);
  const cleanUp = (): void => {
    for (const suffix of Object.values(SkillMailboxFile)) rmSync(at(suffix), { force: true });
  };
  try {
    let bodySha256 = '';
    if (call.body !== null) {
      if ('file' in call.body) copyFileSync(call.body.file, at(SkillMailboxFile.Body));
      else
        writeFileSync(
          at(SkillMailboxFile.Body),
          'text' in call.body ? call.body.text : call.body.bytes,
          { mode: 0o600 },
        );
      // Hashed from the copy, which is what the daemon reads.
      bodySha256 = createHash('sha256')
        .update(readFileSync(at(SkillMailboxFile.Body)))
        .digest('hex');
    }
    const sentAt = clock.now();
    const request: SkillMailboxRequest = {
      method: call.method,
      path: call.path,
      headers: call.headers,
      hasBody: call.body !== null,
      sentAt,
      signature: createHmac('sha256', token)
        .update(
          skillMailboxSigningText({
            id,
            sentAt,
            method: call.method,
            path: call.path,
            headers: call.headers,
            bodySha256,
          }),
        )
        .digest('hex'),
    };
    // The daemon answers a name that ends in the request suffix, so the file appears there whole.
    const staged = `${requestPath}.tmp`;
    writeFileSync(staged, JSON.stringify(request), { mode: 0o600 });
    renameSync(staged, requestPath);
  } catch (error) {
    cleanUp();
    rmSync(`${requestPath}.tmp`, { force: true });
    const code = codeOf(error);
    if (code !== null && NOT_WRITABLE.has(code)) throw new MailboxNotWritableError(code);
    throw new MailboxNoAnswerError(code ?? 'write failed');
  }

  const started = clock.now();
  let pickedUp = false;
  let poll = FIRST_POLL_MS;
  for (;;) {
    const raw = readAnswer(at(SkillMailboxFile.Response));
    if (raw !== null) {
      rmSync(at(SkillMailboxFile.Response), { force: true });
      const answer = SkillMailboxResponse.safeParse(parseJson(raw));
      if (!answer.success || answer.data.status < 200)
        throw new MailboxMayHaveRunError('the answer is not one 10db writes');
      const { status } = answer.data;
      // A Response with one of these statuses must have no body at all.
      const bodyless = status === 204 || status === 205 || status === 304;
      return new Response(bodyless ? null : Buffer.from(answer.data.body, 'base64'), { status });
    }
    if (!pickedUp && !existsSync(requestPath)) pickedUp = true;
    const waited = clock.now() - started;
    if (waited > (pickedUp ? ANSWER_MS : PICKUP_MS)) {
      cleanUp();
      if (pickedUp) throw new MailboxMayHaveRunError('no answer');
      throw new MailboxNoAnswerError('nobody read the request');
    }
    await clock.wait(poll);
    poll = Math.min(poll * 2, LAST_POLL_MS);
  }
}

function readAnswer(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}
