import {
  execFile,
  execFileSync,
  type ExecFileSyncOptionsWithStringEncoding,
} from 'node:child_process';
import { createHash } from 'node:crypto';
import { SECRET_CHARACTERS } from '@10db/contracts';
import { z } from 'zod';
import { KEYCHAIN_COMMENT } from './keychain-labels';
import { KeychainService } from './keychain-service';

/** The Keychain account of the builder's Artificial Analysis key. */
export const AA_KEY_ACCOUNT = 'artificial-analysis-api-key';
/** The Keychain account of the builder's OpenRouter key. */
export const OPENROUTER_KEY_ACCOUNT = 'openrouter-api-key';
/**
 * The Keychain account of the token that signs this Mac's calls to its review router.
 * @public
 */
export const REVIEW_CONTROL_TOKEN_ACCOUNT = 'review-control-token';
/** The Keychain account of the token `cloudflared` runs this Mac's review tunnel with. */
export const REVIEW_TUNNEL_TOKEN_ACCOUNT = 'review-tunnel-token';
/** The Keychain account of the key the review door checks the router's signatures with (base64). */
export const REVIEW_DOOR_KEY_ACCOUNT = 'review-door-key';
/** The Keychain account an earlier 10db kept the Slack bot token under, before tokens were kept by workspace. */
export const LEGACY_SLACK_BOT_ACCOUNT = 'slack-bot';
/** The Keychain account of one Slack workspace's bot token. */
export const slackBotAccount = (teamId: string): string => `slack-bot:${teamId}`;
/** The Keychain account of the host's VAPID key pair, kept as one secret: `<public>.<private>`, both base64url. */
export const VAPID_ACCOUNT = 'web-push-vapid';
const KEYCHAIN_TIMEOUT_MS = 5_000;
/** `security` exits with this status when the Keychain has no such item. */
const ITEM_NOT_FOUND = 44;
const SAFE_ACCOUNT = /^[A-Za-z0-9:_.-]+$/;
/** What `security -i` takes inside double quotes as one word. */
const SAFE_LABEL = /^[^"\\\p{Cc}]{1,128}$/u;
const FINGERPRINT_HEX = 16;

type KeychainExec = (
  command: string,
  args: readonly string[],
  options: ExecFileSyncOptionsWithStringEncoding,
) => string;

/** `exec` without blocking the event loop: what a read on a request or a decision uses. */
type KeychainExecAsync = (
  command: string,
  args: readonly string[],
  options: { readonly encoding: 'utf8'; readonly timeout: number },
) => Promise<string>;

/**
 * `execFile` as a promise, failing with the shape `execFileSync` fails with (`status` the exit status,
 * `code` ETIMEDOUT on a timeout), so one reading of a failure serves both.
 */
export const execFileAsync: KeychainExecAsync = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(command, [...args], { ...options }, (error, stdout) => {
      if (error === null) {
        resolve(stdout);
        return;
      }
      // Node reports an exit status as a numeric `code`, and a timeout as `killed` with a signal.
      const e = execFailure(error);
      reject(
        Object.assign(new Error('security failed'), {
          status: typeof e.code === 'number' ? e.code : null,
          code: e.killed === true ? 'ETIMEDOUT' : typeof e.code === 'string' ? e.code : undefined,
          signal: e.signal ?? null,
        }),
      );
    });
  });

/** What a failed child process carries that is safe to read: codes only, never its command line or output. */
const ExecFailure = z.object({
  status: z.number().nullish(),
  code: z.union([z.string(), z.number()]).nullish(),
  signal: z.string().nullish(),
  killed: z.boolean().nullish(),
});

function execFailure(error: unknown): z.infer<typeof ExecFailure> {
  const parsed = ExecFailure.safeParse(error);
  return parsed.success ? parsed.data : {};
}

/** The Keychain could not be read or written. The message names the item and the status, never a value. */
export class KeychainError extends Error {
  override readonly name = 'KeychainError';
}

/**
 * Items in the login Keychain under one service (`keychain-service.ts` picks it). Secrets are read when needed
 * and never cached.
 */
export interface Keychain {
  /** The service every item is kept under; a script that reads an item itself names it too. */
  readonly service: string;
  /** The secret, or null when the item is missing or empty. */
  read(account: string): string | null;
  /** `read` without blocking the event loop, for a request or a decision that waits on it. */
  readAsync(account: string): Promise<string | null>;
  /**
   * Adds or replaces the item with `label` (what Keychain Access shows, from `keychain-labels.ts`) and 10db's
   * comment, then reads it back.
   */
  write(account: string, secret: string, label: string): void;
  /** Deletes the item; one that is already missing is not an error. */
  remove(account: string): void;
}

function failure(error: unknown): string {
  // Execution errors carry the command line and its output, which can hold a value; only the codes are used.
  const e = execFailure(error);
  if (e.code === 'ETIMEDOUT') return `timed out after ${String(KEYCHAIN_TIMEOUT_MS / 1000)} s`;
  if (typeof e.status === 'number') return `security exit status ${String(e.status)}`;
  return (typeof e.code === 'string' ? e.code : null) ?? e.signal ?? 'unknown error';
}

/**
 * A Keychain over `exec`. Only "item not found" means there is no secret; a timeout, a locked or
 * unreachable Keychain or a denied prompt throws, because telling the builder to add a secret that
 * exists would send them the wrong way.
 */
export function keychainWith(
  exec: KeychainExec,
  // A caller with no async exec reads through the sync one, which blocks only as long as it does.
  execAsync: KeychainExecAsync = (command, args, options) =>
    Promise.resolve().then(() =>
      exec(command, args, { ...options, stdio: ['ignore', 'pipe', 'ignore'] }),
    ),
  service: string = KeychainService.Dev,
): Keychain {
  const READ_ARGS = (account: string): string[] => [
    'find-generic-password',
    '-s',
    service,
    '-a',
    account,
    '-w',
  ];
  const valueOf = (output: string): string | null => {
    const value = output.trim();
    return value.length > 0 ? value : null;
  };
  const readFailed = (account: string, error: unknown): null => {
    // A thrown exec error has a numeric `status` when security ran and exited non-zero.
    if (execFailure(error).status === ITEM_NOT_FOUND) return null;
    throw new KeychainError(`Reading the Keychain item ${account} failed (${failure(error)})`);
  };
  const read = (account: string): string | null => {
    try {
      return valueOf(
        exec('/usr/bin/security', READ_ARGS(account), {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: KEYCHAIN_TIMEOUT_MS,
        }),
      );
    } catch (error) {
      return readFailed(account, error);
    }
  };
  return {
    service,
    read,
    async readAsync(account) {
      try {
        return valueOf(
          await execAsync('/usr/bin/security', READ_ARGS(account), {
            encoding: 'utf8',
            timeout: KEYCHAIN_TIMEOUT_MS,
          }),
        );
      } catch (error) {
        return readFailed(account, error);
      }
    },
    write(account, secret, label) {
      if (!SAFE_ACCOUNT.test(account))
        throw new KeychainError(`${account} is not a Keychain account name 10db writes`);
      if (!SAFE_LABEL.test(label))
        throw new KeychainError(
          `The label for ${account} must be 1 to 128 characters with no double quotes, backslashes or control characters`,
        );
      if (!SECRET_CHARACTERS.test(secret))
        throw new KeychainError(
          'The secret must be printable ASCII with no spaces, double quotes or backslashes',
        );
      try {
        // Interactive mode reads the command from standard input, so the secret is never on a command line.
        exec('/usr/bin/security', ['-i'], {
          encoding: 'utf8',
          input: `add-generic-password -U -s ${service} -l "${label}" -j "${KEYCHAIN_COMMENT}" -a "${account}" -w "${secret}"\n`,
          stdio: ['pipe', 'ignore', 'ignore'],
          timeout: KEYCHAIN_TIMEOUT_MS,
        });
      } catch (error) {
        throw new KeychainError(`Writing the Keychain item ${account} failed (${failure(error)})`);
      }
      // `security -i` can report a failed command without a failing exit status.
      if (read(account) !== secret)
        throw new KeychainError(`The Keychain did not store the secret for ${account} as given`);
    },
    remove(account) {
      if (!SAFE_ACCOUNT.test(account))
        throw new KeychainError(`${account} is not a Keychain account name 10db removes`);
      try {
        exec('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account], {
          encoding: 'utf8',
          stdio: ['ignore', 'ignore', 'ignore'],
          timeout: KEYCHAIN_TIMEOUT_MS,
        });
      } catch (error) {
        if (execFailure(error).status === ITEM_NOT_FOUND) return;
        throw new KeychainError(`Removing the Keychain item ${account} failed (${failure(error)})`);
      }
    },
  };
}

/** The login Keychain under `service`; the daemon's entry picks the service with `keychainServiceFor`. */
export const systemKeychainFor = (service: KeychainService): Keychain =>
  keychainWith(execFileSync, execFileAsync, service);

/** The login Keychain under the service dev runs share: what a live test that writes real items uses. */
export const devKeychain: Keychain = systemKeychainFor(KeychainService.Dev);

/** For a daemon started without a Keychain (tests): nothing to read, and writing is refused. */
export const unavailableKeychain: Keychain = {
  service: KeychainService.Dev,
  read: () => null,
  readAsync: () => Promise.resolve(null),
  write: (account) => {
    throw new KeychainError(
      `No Keychain is available to this daemon, so ${account} was not written`,
    );
  },
  remove: (account) => {
    throw new KeychainError(
      `No Keychain is available to this daemon, so ${account} was not removed`,
    );
  },
};

/** Enough to tell two secrets apart, never enough to recover one. */
export function secretFingerprint(secret: string): string {
  return `sha256:${createHash('sha256').update(secret).digest('hex').slice(0, FINGERPRINT_HEX)}`;
}
