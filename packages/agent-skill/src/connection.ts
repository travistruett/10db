import { accessSync, constants, createReadStream, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { z } from 'zod';
import {
  AGENT_SKILL_TOKEN_FILE,
  ANSWERER_HEADER,
  Answerer,
  SKILL_VERSION_HEADER,
} from '@10db/contracts';
import { AppUnreachableError, TendbError } from './errors';
import {
  MailboxMayHaveRunError,
  MailboxNotWritableError,
  sendThroughMailbox,
  type MailboxCall,
} from './mailbox-fetch';
import { parseJson } from './read-json';

export interface Connection {
  base: string;
  token: string;
  /** The daemon's file mailbox, tried when the port can't be reached; null when the daemon names none. */
  mailbox?: string | null;
}

export type Api = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** One call as it goes out; `headers` go beside the ones every call carries. */
export interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

/** What the daemon answered, a refusal included, before anything reads it. */
export interface Answered {
  readonly status: number;
  readonly bytes: Uint8Array;
}

export type Exchange = (call: Call) => Promise<Answered>;

/** A file sent as a request's whole body, streamed from disk rather than read into memory or JSON. */
export class FileBody {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }
}

/** A multipart form: its text fields, and files read from disk when it is sent. */
export class FormBody {
  readonly fields: readonly (readonly [name: string, value: string])[];
  readonly files: readonly { readonly field: string; readonly path: string }[];

  constructor(fields: FormBody['fields'], files: FormBody['files']) {
    this.fields = fields;
    this.files = files;
  }
}

/** A body ready to send: its content type, and its content in the form both ways in take. */
interface Encoded {
  readonly type: string;
  readonly content: NonNullable<MailboxCall['body']>;
}

async function encoded(body: unknown): Promise<Encoded | null> {
  if (body === undefined) return null;
  // The mailbox copies the file in and never names it to the daemon.
  if (body instanceof FileBody) {
    accessSync(body.path, constants.R_OK);
    return { type: 'application/octet-stream', content: { file: body.path } };
  }
  if (body instanceof FormBody) {
    const form = new FormData();
    for (const [name, value] of body.fields) form.append(name, value);
    for (const { field, path } of body.files)
      form.append(field, new Blob([readFileSync(path)]), basename(path));
    // A Response writes the form out, with the boundary its content type names.
    const written = new Response(form);
    return {
      type: written.headers.get('content-type') ?? '',
      content: { bytes: new Uint8Array(await written.arrayBuffer()) },
    };
  }
  return { type: 'application/json', content: { text: JSON.stringify(body) } };
}

/** The body ready to send. A file of it may have gone since the line named it, and then nothing is sent. */
async function readyBody(body: unknown): Promise<Encoded | null> {
  try {
    return await encoded(body);
  } catch (error) {
    throw new TendbError(
      `Nothing was sent: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function fetchBody(content: Encoded['content'] | undefined): RequestInit {
  if (content === undefined) return {};
  if ('text' in content) return { body: content.text };
  if ('bytes' in content) return { body: content.bytes };
  // A stream body goes out as it is read; fetch needs `duplex` to send one.
  return { body: Readable.toWeb(createReadStream(content.file)), duplex: 'half' };
}

/** The app's data directory on macOS, where its daemon writes `daemon.json` and the skill's own token. */
export const MACOS_APP_DIR_SEGMENTS = ['Library', 'Application Support', '10db'] as const;

export const appDirIn = (home: string): string => join(home, ...MACOS_APP_DIR_SEGMENTS);

const DaemonFile = z.object({ port: z.int(), mailbox: z.string().nullish() });
// The header value must survive HTTP: no whitespace or control characters anywhere.
const Token = z
  .string()
  .trim()
  .regex(/^[^\s\p{Cc}]+$/u);

/** Where the running app listens and the token it takes, read from its data directory. */
export function connectionFrom(appDir: string, readFile: (path: string) => string): Connection {
  let raw: unknown;
  let tokenText: string;
  try {
    raw = JSON.parse(readFile(join(appDir, 'daemon.json')));
    tokenText = readFile(join(appDir, AGENT_SKILL_TOKEN_FILE));
  } catch {
    throw new AppUnreachableError(
      `10db isn't running, or is older than this skill: no daemon.json or ${AGENT_SKILL_TOKEN_FILE} in ${appDir}. Open or restart the 10db app.`,
    );
  }
  const token = Token.safeParse(tokenText);
  if (!token.success) {
    throw new AppUnreachableError(
      `10db isn't running: no usable ${AGENT_SKILL_TOKEN_FILE} in ${appDir}. Open the 10db app.`,
    );
  }
  const file = DaemonFile.safeParse(raw);
  if (!file.success)
    throw new AppUnreachableError('daemon.json has no port. Restart the 10db app.');
  return {
    base: `http://127.0.0.1:${String(file.data.port)}`,
    token: token.data,
    mailbox: file.data.mailbox ?? null,
  };
}

/** A call that reached the daemon and got no answer: sending it again could run it twice. */
function mayHaveRun(conn: Connection, method: string, path: string): TendbError {
  return new TendbError(
    `The connection to 10db at ${conn.base} failed during ${method} ${path}. The call may have run: ` +
      'run `context` to check before retrying.',
  );
}

/**
 * The port failed; the mailbox is the way in from a sandbox that blocks it but lets the session write its temp
 * dir, as Codex's workspace-write mode does. Each failure says what the skill tried, in words.
 */
async function throughMailbox(conn: Connection, call: MailboxCall): Promise<Response> {
  const mailbox = conn.mailbox ?? null;
  if (mailbox === null)
    throw new AppUnreachableError(
      `Couldn't reach 10db at ${conn.base}. Is the app open? daemon.json may be stale.`,
    );
  try {
    return await sendThroughMailbox(mailbox, conn.token, call);
  } catch (error) {
    if (error instanceof MailboxMayHaveRunError) throw mayHaveRun(conn, call.method, call.path);
    if (error instanceof MailboxNotWritableError)
      throw new AppUnreachableError(
        `Couldn't reach 10db at ${conn.base}, and this session's sandbox can't write 10db's mailbox folder at ` +
          `${mailbox}. A sandbox in read-only mode allows neither; run the session in workspace-write mode or wider.`,
      );
    throw new AppUnreachableError(
      `Couldn't reach 10db at ${conn.base} or through its mailbox at ${mailbox}. Is the app open? ` +
        'daemon.json may be stale.',
    );
  }
}

/** The codes of a connect that never reached the daemon: nothing listens, or a sandbox refused the connect. */
const CONNECT_FAILURES = new Set([
  'ECONNREFUSED',
  'EPERM',
  'EACCES',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENETDOWN',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const FailedFetch = z.object({
  cause: z.object({
    code: z.string().optional(),
    errors: z.array(z.object({ code: z.string().optional() })).optional(),
  }),
});

/**
 * Whether a fetch failed before the daemon could have read the request. Only then is the call sent again, through
 * the mailbox: one that failed later may have run, and sending it twice would run it twice.
 */
function neverConnected(error: unknown): boolean {
  const failed = FailedFetch.safeParse(error);
  if (!failed.success) return false;
  const { code, errors } = failed.data.cause;
  const codes = [code, ...(errors ?? []).map((each) => each.code)];
  return codes.some((each) => each !== undefined && CONNECT_FAILURES.has(each));
}

const SkillVersionRefusal = z.object({ error: z.literal('skill_version'), message: z.string() });

/**
 * One call over HTTP. The token goes only in the Authorization header, or signs a mailbox request. A refused
 * token throws, and so does a refusal because the skill is not the version the app ships, whose own message is
 * shown as it is; any other answer is the caller's to read.
 */
export function httpExchange(
  conn: Connection,
  skillVersion: string | null,
  fetchImpl: typeof fetch = fetch,
): Exchange {
  return async ({ method, path, headers: own = {}, body }) => {
    const sent = await readyBody(body);
    const headers = {
      ...own,
      // The skill acts for an agent, never the builder; the daemon holds its token as an agent's too.
      [ANSWERER_HEADER]: Answerer.Agent,
      ...(skillVersion === null ? {} : { [SKILL_VERSION_HEADER]: skillVersion }),
      ...(sent === null ? {} : { 'content-type': sent.type }),
    };
    let res: Response;
    try {
      res = await fetchImpl(conn.base + path, {
        method,
        headers: { authorization: `Bearer ${conn.token}`, ...headers },
        ...fetchBody(sent?.content),
      });
    } catch (error) {
      if (!neverConnected(error)) throw mayHaveRun(conn, method, path);
      res = await throughMailbox(conn, { method, path, headers, body: sent?.content ?? null });
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      throw mayHaveRun(conn, method, path);
    }
    if (res.status === 401) {
      throw new TendbError('10db refused the token (401). Restart the app or rerun.', 401);
    }
    if (res.status === 409) {
      const refusal = SkillVersionRefusal.safeParse(parseJson(textOf(bytes)));
      if (refusal.success) throw new TendbError(refusal.data.message, 409);
    }
    return { status: res.status, bytes };
  };
}

export const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

export const succeeded = ({ status }: Answered): boolean => status >= 200 && status < 300;

/** The API as JSON in and JSON out: a refusal, or an answer that isn't JSON, throws. */
export function jsonApi(exchange: Exchange): Api {
  return async (method, path, body) => {
    const answered = await exchange({ method, path, body });
    const text = textOf(answered.bytes);
    if (!succeeded(answered)) {
      throw new TendbError(
        `${method} ${path} failed with ${String(answered.status)}: ${text}`,
        answered.status,
      );
    }
    if (text === '') return null;
    const parsed = parseJson(text);
    if (parsed === undefined) {
      throw new TendbError(
        `${method} ${path} answered something that isn't JSON: ${text.slice(0, 200)}`,
      );
    }
    return parsed;
  };
}

/** The JSON API over HTTP, or the mailbox where the port is blocked. */
export const httpApi = (...way: Parameters<typeof httpExchange>): Api =>
  jsonApi(httpExchange(...way));
