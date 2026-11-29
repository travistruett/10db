import { lookup as dnsLookup } from 'node:dns/promises';
import {
  CreateInstallAnswer,
  CreateLinkAnswer,
  DomainError,
  REVIEW_MAIL_MAX,
  REVIEW_V,
  RouterCheckAnswer,
  type CreateInstallBody,
  type CreateLinkBody,
  type MailAck,
  type MailAckBody,
  type PutLinkBody,
  type ReviewInstallId,
  type ReviewLabel,
  type PutDoorKeyBody,
  type RouterCheckBody,
} from '@10db/contracts';
import { z } from 'zod';
import { REVIEW_CONTROL_TOKEN_ACCOUNT, type Keychain } from '../environment';
import { outboundFetch, pinnedFetch } from '../outbound';

// The daemon's side of the router's control API (`control.<domain>`): one function a call, each through
// `outboundFetch` with a 10 s limit, sending and parsing the contract's schemas. Anything else becomes
// a typed error. The control token is read from the Keychain for each call and never kept.

const CALL_LIMIT_MS = 10_000;
/** `GET /mail`'s limit, which covers reading a backlog of up to 400 notes on a slow link. */
const MAIL_LIMIT_MS = 120_000;
/** The longest answer read; the router's are a few hundred bytes. */
const ANSWER_MAX = 64 * 1024;
/** The longest `GET /mail` read: 400 notes of 4,000 characters, each escaped at worst. */
const MAIL_ANSWER_MAX = 24 * 1024 * 1024;

/**
 * A pull's envelope, read loosely: each note is parsed on its own, so one bad note refuses only itself.
 */
const MailEnvelope = z.object({
  v: z.literal(REVIEW_V),
  notes: z.array(z.unknown()).max(REVIEW_MAIL_MAX),
});
export type MailEnvelope = z.infer<typeof MailEnvelope>;

/** The router could not be reached, timed out, or failed on its side (5xx); the API answers 502. */
export class RouterUnreachableError extends DomainError {
  override readonly name: string = 'RouterUnreachableError';
  /** No answer, or one this 10db can't read: the router may have done what it was asked. */
  readonly mayHaveActed: boolean;
  constructor(message: string, mayHaveActed = false) {
    super('upstream', message);
    this.mayHaveActed = mayHaveActed;
  }
}

/** Cloudflare's error 1102: the Worker ran over its plan's CPU limit. */
export class RouterCpuLimitError extends RouterUnreachableError {
  override readonly name: string = 'RouterCpuLimitError';
}

/** The router answered and refused (4xx), in its own words; the API answers 409. */
export class RouterRefusedError extends DomainError {
  override readonly name = 'RouterRefusedError';
  /** The router's HTTP status. */
  readonly status: number;
  constructor(status: number, message: string) {
    super('conflict', message);
    this.status = status;
  }
}

/** `PUT /links/<label>` answered 404: the router holds no such link, so there is nothing left to tell it. */
export class RouterLinkGoneError extends DomainError {
  override readonly name = 'RouterLinkGoneError';
  constructor(label: ReviewLabel) {
    super('not_found', `The router holds no link ${label}.`);
  }
}

/** A setup key or token no header can carry; its words are never repeated. */
export class RouterCredentialError extends DomainError {
  override readonly name = 'RouterCredentialError';
  constructor(message: string) {
    super('invalid', message);
  }
}

/** The Keychain's control token is another install's: another 10db on this Mac connected since. */
export class RouterTokenMismatchError extends DomainError {
  override readonly name = 'RouterTokenMismatchError';
  constructor() {
    super(
      'conflict',
      "Another 10db on this Mac has connected to a router since, so the Keychain's token is its own. It was left alone.",
    );
  }
}

/** What a header may carry: visible ASCII. */
const SENDABLE = /^[\x21-\x7e]+$/;

/** Why a call failed, with no part of what was sent: a fetch's own words can quote a header. */
function failureOf(error: unknown, limitMs: number): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
    return `no answer in ${String(limitMs / 1000)} s`;
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code =
    typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string'
      ? cause.code
      : null;
  return code === null ? 'no connection' : `no connection (${code})`;
}

/** An address Connect may not call: not `https`, nor `http` to this Mac; the API answers 400. */
export class RouterAddressError extends DomainError {
  override readonly name = 'RouterAddressError';
  constructor(message: string) {
    super('invalid', message);
  }
}

/** Every address a name resolves to. */
export type AddressLookup = (host: string) => Promise<readonly string[]>;

const systemLookup: AddressLookup = async (host) =>
  (await dnsLookup(host, { all: true })).map((found) => found.address);

/** 127.0.0.0/8 and `::1`, also as IPv4-mapped. */
function isLoopbackAddress(address: string): boolean {
  const v4 = address.startsWith('::ffff:') ? address.slice('::ffff:'.length) : address;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4) || address === '::1';
}

/** The router's refusal body; only its words are kept. */
const Refusal = z.object({
  error: z.string().max(200),
  message: z.string().max(2_000).optional(),
});

function wordsOf(text: string): string | null {
  try {
    const parsed = Refusal.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    return parsed.data.message ?? parsed.data.error;
  } catch {
    return null;
  }
}

/** The answer's text, read as it arrives; null, with the rest cancelled, once it passes `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > max) {
    await response.body?.cancel();
    return null;
  }
  if (response.body === null) return '';
  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > max) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export interface ControlClient {
  /** Refuses an address no call may go to, before anything is sent. */
  checkAddress(address: string): Promise<void>;
  /** `POST /installs` with the setup key; makes the install, its tunnel and its DNS name. */
  createInstall(
    address: string,
    setupKey: string,
    doorSocket: string,
  ): Promise<CreateInstallAnswer>;
  /** `PUT /door-key`: sets or rotates the key the Worker signs the door's requests with. */
  putDoorKey(address: string, install: ReviewInstallId, key: string): Promise<void>;
  /**
   * `DELETE /install`: the tunnel, its DNS name and the install's storage. `token` is for Connect's undo,
   * which may run before the token reached the Keychain; otherwise it is read from there and must be
   * `install`'s.
   */
  deleteInstall(address: string, install: ReviewInstallId, token?: string): Promise<void>;
  /** `POST /check`: one signed `hello` through the tunnel, with one password hash first when asked. */
  check(address: string, install: ReviewInstallId, password: boolean): Promise<RouterCheckAnswer>;
  /** `GET /mail`: the notes the Mac has answered neither way, each still unparsed. */
  mail(address: string, install: ReviewInstallId): Promise<MailEnvelope>;
  /** `POST /mail/ack`: one answer for each note the pull could read. */
  ackMail(address: string, install: ReviewInstallId, answers: readonly MailAck[]): Promise<void>;
  /** `POST /links`: the router mints a label and keeps the secret's hash, the password's and the names. */
  createLink(
    address: string,
    install: ReviewInstallId,
    body: Omit<CreateLinkBody, 'v'>,
  ): Promise<CreateLinkAnswer>;
  /** `PUT /links/<label>`; a link the router doesn't hold is `RouterLinkGoneError`. */
  putLink(
    address: string,
    install: ReviewInstallId,
    label: ReviewLabel,
    body: Omit<PutLinkBody, 'v'>,
  ): Promise<void>;
  /** `POST /links/<label>/check`: one signed `hello` through the tunnel at the link's generation. */
  checkLink(
    address: string,
    install: ReviewInstallId,
    label: ReviewLabel,
    password: boolean,
  ): Promise<RouterCheckAnswer>;
}

export function createControlClient(deps: {
  keychain: Keychain;
  /** The network for `https` routers; an `http` one on this Mac is called through `pinnedFetch`. */
  fetch?: typeof fetch;
  lookup?: AddressLookup;
}): ControlClient {
  const fetchFn = deps.fetch ?? outboundFetch;
  const lookup = deps.lookup ?? systemLookup;

  /**
   * `https`, or `http` whose name resolves only to this Mac: a `.localhost` name is checked by address.
   * For `http`, `pin` is the addresses the check passed, so the call connects where the check looked
   * rather than resolving the name again, and still names the router in its URL and `Host`.
   */
  async function checkAddress(
    address: string,
  ): Promise<{ base: URL; pin: readonly string[] | null }> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new RouterAddressError("That isn't a router address; enter its https address.");
    }
    if (url.protocol === 'https:') return { base: url, pin: null };
    if (url.protocol !== 'http:') throw new RouterAddressError("Enter the router's https address.");
    const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
    let addresses: readonly string[];
    try {
      addresses = await lookup(host);
    } catch {
      throw new RouterAddressError(
        `${url.hostname} doesn't resolve; http works only for a router on this Mac.`,
      );
    }
    if (addresses.length === 0 || !addresses.every(isLoopbackAddress))
      throw new RouterAddressError(
        `${url.hostname} isn't this Mac; use the router's https address.`,
      );
    return { base: url, pin: addresses };
  }

  /** The Keychain's control token, refused when it is not `install`'s (`rc1.<install>.…`). */
  async function controlToken(install: ReviewInstallId): Promise<string> {
    const token = await deps.keychain.readAsync(REVIEW_CONTROL_TOKEN_ACCOUNT);
    if (token === null)
      throw new RouterRefusedError(
        401,
        'This Mac has no token for its router. Disconnect and connect again.',
      );
    if (token.split('.')[1] !== install) throw new RouterTokenMismatchError();
    return token;
  }

  /** One call; resolves with the answer's text on a 2xx. */
  async function call(
    address: string,
    method: string,
    path: string,
    bearer: string,
    body: object | null,
    max = ANSWER_MAX,
    limitMs = CALL_LIMIT_MS,
  ): Promise<string> {
    const { base, pin } = await checkAddress(address);
    if (!SENDABLE.test(bearer))
      throw new RouterCredentialError(
        "The key holds a space or a character that is not printable; copy it again from the deploy's output.",
      );
    const pinned = pin === null ? null : pinnedFetch(pin);
    let response: Response;
    let text: string | null;
    try {
      response = await (pinned?.fetch ?? fetchFn)(new URL(path, base), {
        method,
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(body === null ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(limitMs),
      });
      text = await readCapped(response, max);
    } catch (error) {
      throw new RouterUnreachableError(
        `The router at ${base.origin} didn't answer: ${failureOf(error, limitMs)}.`,
        true,
      );
    } finally {
      pinned?.close();
    }
    if (text === null)
      throw new RouterUnreachableError(
        `The router at ${base.origin} sent an answer too long to read.`,
        true,
      );
    if (
      response.status === 503 &&
      (response.headers.get('cf-error-type') === '1102' || /\b1102\b/.test(text))
    )
      throw new RouterCpuLimitError(
        "Cloudflare stopped the router at its plan's CPU limit (error 1102).",
      );
    if (response.status >= 200 && response.status < 300) return text;
    if (response.status >= 400 && response.status < 500) {
      const said = wordsOf(text) ?? `HTTP ${String(response.status)}`;
      throw new RouterRefusedError(response.status, `The router refused: ${said}`);
    }
    // A 5xx, or a redirect, which no control call answers with.
    const said = wordsOf(text);
    throw new RouterUnreachableError(
      `The router at ${base.origin} answered HTTP ${String(response.status)}${said === null ? '' : `: ${said}`}`,
    );
  }

  /** Parses a 2xx answer with the contract's schema; any other shape is the router's fault. */
  function parse<T>(schema: z.ZodType<T>, text: string, what: string): T {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new RouterUnreachableError(`The router's answer to ${what} isn't JSON.`, true);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success)
      throw new RouterUnreachableError(
        `The router's answer to ${what} isn't one this 10db reads.`,
        true,
      );
    return parsed.data;
  }

  return {
    async checkAddress(address) {
      await checkAddress(address);
    },
    async createInstall(address, setupKey, doorSocket) {
      const body: CreateInstallBody = { v: REVIEW_V, doorSocket };
      try {
        const text = await call(address, 'POST', '/installs', setupKey, body);
        return parse(CreateInstallAnswer, text, 'the new install');
      } catch (error) {
        if (error instanceof RouterUnreachableError && error.mayHaveActed)
          throw new RouterUnreachableError(
            `${error.message} An install may be left in the router's Cloudflare account; the setup guide's clean-up section says how to find and delete it.`,
            true,
          );
        throw error;
      }
    },
    async putDoorKey(address, install, key) {
      const body: PutDoorKeyBody = { v: REVIEW_V, key };
      await call(address, 'PUT', '/door-key', await controlToken(install), body);
    },
    async deleteInstall(address, install, token) {
      await call(address, 'DELETE', '/install', token ?? (await controlToken(install)), null);
    },
    async check(address, install, password) {
      const body: RouterCheckBody = { v: REVIEW_V, password };
      const text = await call(address, 'POST', '/check', await controlToken(install), body);
      return parse(RouterCheckAnswer, text, 'the check');
    },
    async mail(address, install) {
      const token = await controlToken(install);
      const text = await call(address, 'GET', '/mail', token, null, MAIL_ANSWER_MAX, MAIL_LIMIT_MS);
      return parse(MailEnvelope, text, 'the mail pull');
    },
    async ackMail(address, install, answers) {
      const body: MailAckBody = { v: REVIEW_V, answers: [...answers] };
      await call(address, 'POST', '/mail/ack', await controlToken(install), body);
    },
    async createLink(address, install, link) {
      const body: CreateLinkBody = { v: REVIEW_V, ...link };
      const text = await call(address, 'POST', '/links', await controlToken(install), body);
      return parse(CreateLinkAnswer, text, 'the new link');
    },
    async putLink(address, install, label, link) {
      const body: PutLinkBody = { v: REVIEW_V, ...link };
      try {
        await call(address, 'PUT', `/links/${label}`, await controlToken(install), body);
      } catch (error) {
        if (error instanceof RouterRefusedError && error.status === 404)
          throw new RouterLinkGoneError(label);
        throw error;
      }
    },
    async checkLink(address, install, label, password) {
      const body: RouterCheckBody = { v: REVIEW_V, password };
      const path = `/links/${label}/check`;
      const text = await call(address, 'POST', path, await controlToken(install), body);
      return parse(RouterCheckAnswer, text, 'the check');
    },
  };
}
