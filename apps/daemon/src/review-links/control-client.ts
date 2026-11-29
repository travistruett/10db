import { lookup as dnsLookup } from 'node:dns/promises';
import {
  CreateInstallAnswer,
  DomainError,
  REVIEW_V,
  RouterCheckAnswer,
  type CreateInstallBody,
  type PutDoorKeyBody,
  type RouterCheckBody,
} from '@10db/contracts';
import { z } from 'zod';
import { REVIEW_CONTROL_TOKEN_ACCOUNT, type Keychain } from '../environment';
import { outboundFetch } from '../outbound';

// The daemon's side of the router's control API (`control.<domain>`): one function a call, each through
// `outboundFetch` with a 10 s limit, sending and parsing the contract's schemas. Anything else becomes
// a typed error. The control token is read from the Keychain for each call and never kept.

const CALL_LIMIT_MS = 10_000;
/** The longest answer read; the router's are a few hundred bytes. */
const ANSWER_MAX = 64 * 1024;

/** The router could not be reached, timed out, or failed on its side (5xx); the API answers 502. */
export class RouterUnreachableError extends DomainError {
  override readonly name: string = 'RouterUnreachableError';
  constructor(message: string) {
    super('upstream', message);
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

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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
  putDoorKey(address: string, key: string): Promise<void>;
  /**
   * `DELETE /install`: the tunnel, its DNS name and the install's storage. `token` is for Connect's undo,
   * which may run before the token reached the Keychain; otherwise it is read from there.
   */
  deleteInstall(address: string, token?: string): Promise<void>;
  /** `POST /check`: one signed `hello` through the tunnel, with one password hash first when asked. */
  check(address: string, password: boolean): Promise<RouterCheckAnswer>;
}

export function createControlClient(deps: {
  keychain: Keychain;
  fetch?: typeof fetch;
  lookup?: AddressLookup;
}): ControlClient {
  const fetchFn = deps.fetch ?? outboundFetch;
  const lookup = deps.lookup ?? systemLookup;

  /** `https`, or `http` whose name resolves only to this Mac: a `.localhost` name is checked by address. */
  async function checkAddress(address: string): Promise<URL> {
    let url: URL;
    try {
      url = new URL(address);
    } catch {
      throw new RouterAddressError("That isn't a router address; enter its https address.");
    }
    if (url.protocol === 'https:') return url;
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
    return url;
  }

  async function controlToken(): Promise<string> {
    const token = await deps.keychain.readAsync(REVIEW_CONTROL_TOKEN_ACCOUNT);
    if (token === null)
      throw new RouterRefusedError(
        401,
        'This Mac has no token for its router. Disconnect and connect again.',
      );
    return token;
  }

  /** One call; resolves with the answer's text on a 2xx. */
  async function call(
    address: string,
    method: string,
    path: string,
    bearer: string,
    body: object | null,
  ): Promise<string> {
    const base = await checkAddress(address);
    let response: Response;
    let text: string | null;
    try {
      response = await fetchFn(new URL(path, base), {
        method,
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(body === null ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(CALL_LIMIT_MS),
      });
      text = await readCapped(response, ANSWER_MAX);
    } catch (error) {
      throw new RouterUnreachableError(
        `The router at ${base.origin} didn't answer: ${words(error)}`,
      );
    }
    if (text === null)
      throw new RouterUnreachableError(
        `The router at ${base.origin} sent an answer too long to read.`,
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
      throw new RouterUnreachableError(`The router's answer to ${what} isn't JSON.`);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success)
      throw new RouterUnreachableError(`The router's answer to ${what} isn't one this 10db reads.`);
    return parsed.data;
  }

  return {
    async checkAddress(address) {
      await checkAddress(address);
    },
    async createInstall(address, setupKey, doorSocket) {
      const body: CreateInstallBody = { v: REVIEW_V, doorSocket };
      const text = await call(address, 'POST', '/installs', setupKey, body);
      return parse(CreateInstallAnswer, text, 'the new install');
    },
    async putDoorKey(address, key) {
      const body: PutDoorKeyBody = { v: REVIEW_V, key };
      await call(address, 'PUT', '/door-key', await controlToken(), body);
    },
    async deleteInstall(address, token) {
      await call(address, 'DELETE', '/install', token ?? (await controlToken()), null);
    },
    async check(address, password) {
      const body: RouterCheckBody = { v: REVIEW_V, password };
      const text = await call(address, 'POST', '/check', await controlToken(), body);
      return parse(RouterCheckAnswer, text, 'the check');
    },
  };
}
