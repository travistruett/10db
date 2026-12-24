import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import { systemClock, type Clock, type Timer } from '../clock';
import type { Logger } from '../log';
import { hideSecrets } from './codex-key-delivery';

/** The part of a child process the client uses, so a test can stand in for the agent. */
export interface StdioChild {
  readonly pid: number | undefined;
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: (code: number | null) => void): unknown;
}

const STDERR_TAIL_CHARS = 4096;
const METHOD_NOT_FOUND = -32601;
const EXIT_DRAIN_MS = 1_000;

/** An error answer from the child, or a call that could not be answered. */
export class StdioRpcError extends Error {
  readonly code: number;
  constructor(message: string, code: number) {
    super(message);
    this.name = 'StdioRpcError';
    this.code = code;
  }
}

/** The code of a `StdioRpcError` that did not come from the server. */
export const CLIENT_ERROR_CODE = 0;

export interface StdioRpc {
  call<T>(method: string, params: unknown, schema: z.ZodType<T>): Promise<T>;
  notify(method: string, params?: unknown): void;
  onNotification(handler: (n: { method: string; params: unknown }) => void): void;
  /**
   * Answers the server's requests for `method` with what `handler` resolves to, or an error when it
   * throws. A method with no handler is answered -32601, so the server treats it as declined.
   */
  onRequest(method: string, handler: (request: ServerRequest) => Promise<unknown>): void;
  readonly exited: Promise<{ readonly code: number | null; readonly stderr: string }>;
  /** Stops the child with `signal`, SIGTERM when none is given. */
  close(signal?: NodeJS.Signals): void;
}

/** A request the server sent the client: its JSON-RPC id, which `serverRequest/resolved` names, and params. */
export interface ServerRequest {
  readonly id: number | string;
  readonly params: unknown;
}

/** The code 10db answers a request with when its handler failed. */
const HANDLER_FAILED = -32603;

const Message = z.looseObject({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.looseObject({ code: z.number(), message: z.string() }).optional(),
});

interface Pending {
  /** Checks an answer against the call's schema and settles the call with it. */
  readonly accept: (raw: unknown) => void;
  readonly reject: (error: Error) => void;
}

/**
 * A JSON-RPC client over a child's stdin and stdout, one message per line. `peer` names the child in logs and
 * errors. None of `secrets` appears in anything read from the child: its messages, and the stderr a failure quotes.
 */
export function createStdioRpc(
  child: StdioChild,
  log: Pick<Logger, 'warn'>,
  peer: string,
  clock: Clock = systemClock,
  secrets: readonly string[] = [],
): StdioRpc {
  const pending = new Map<number, Pending>();
  const handlers: ((n: { method: string; params: unknown }) => void)[] = [];
  const requestHandlers = new Map<string, (request: ServerRequest) => Promise<unknown>>();
  let nextId = 1;
  let stderr = '';
  let closed = false;
  let finalized = false;

  const send = (message: object): void => {
    if (closed) return;
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };

  // A write to a child that has gone is an error event on stdin; unhandled it would end the daemon.
  // Killing the child brings its exit, which settles every open call.
  child.stdin.on('error', (error: NodeJS.ErrnoException) => {
    log.warn({ code: error.code }, `writing to ${peer} failed`);
    child.kill();
  });

  child.stderr.on('data', (chunk: Buffer | string) => {
    if (finalized) return;
    // Before the slice, which could cut a secret in two.
    stderr = hideSecrets(stderr + chunk.toString(), secrets).slice(-STDERR_TAIL_CHARS);
  });

  const handleLine = (raw: string): void => {
    const line = hideSecrets(raw, secrets);
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      log.warn({ length: line.length }, `${peer} wrote a line that is not JSON`);
      return;
    }
    const parsed = Message.safeParse(json);
    if (!parsed.success) {
      log.warn({ length: line.length }, `${peer} wrote a message of an unknown shape`);
      return;
    }
    const message = parsed.data;
    if (message.method !== undefined && message.id !== undefined) {
      const id = message.id;
      const method = message.method;
      const handler = requestHandlers.get(method);
      if (handler === undefined) {
        send({
          id,
          error: { code: METHOD_NOT_FOUND, message: `10db does not answer ${method}` },
        });
        return;
      }
      void handler({ id, params: message.params }).then(
        (result) => {
          send({ id, result });
        },
        (error: unknown) => {
          log.warn(
            { method, errName: error instanceof Error ? error.name : 'unknown' },
            `a ${peer} request could not be answered`,
          );
          send({ id, error: { code: HANDLER_FAILED, message: `10db could not answer ${method}` } });
        },
      );
      return;
    }
    if (message.method !== undefined) {
      for (const handler of handlers) handler({ method: message.method, params: message.params });
      return;
    }
    if (typeof message.id !== 'number') return;
    const call = pending.get(message.id);
    if (call === undefined) return;
    pending.delete(message.id);
    if (message.error !== undefined) {
      call.reject(new StdioRpcError(message.error.message, message.error.code));
      return;
    }
    call.accept(message.result);
  };

  // Lines end at "\n" only: readline also splits on U+2028 and U+2029, which JSON leaves raw in strings.
  const decoder = new StringDecoder('utf8');
  let buffered = '';
  const consume = (chunk: string): void => {
    if (finalized) return;
    buffered += chunk;
    for (let end = buffered.indexOf('\n'); end >= 0; end = buffered.indexOf('\n')) {
      const line = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      if (line.length > 0) handleLine(line);
    }
  };
  child.stdout.on('data', (chunk: Buffer | string) => {
    consume(typeof chunk === 'string' ? chunk : decoder.write(chunk));
  });

  const exited = new Promise<{ readonly code: number | null; readonly stderr: string }>(
    (resolve) => {
      let code: number | null = null;
      let sawExit = false;
      let stdoutDone = false;
      let stderrDone = false;
      let drainTimer: Timer | null = null;
      const finish = (): void => {
        if (finalized || !sawExit) return;
        finalized = true;
        drainTimer?.cancel();
        drainTimer = null;
        const tail = stderr;
        for (const call of pending.values()) {
          call.reject(
            new StdioRpcError(`${peer} exited (${String(code)}): ${tail}`, CLIENT_ERROR_CODE),
          );
        }
        pending.clear();
        handlers.length = 0;
        requestHandlers.clear();
        resolve({ code, stderr: tail });
      };
      const finishWhenDrained = (): void => {
        if (!sawExit || !stdoutDone || !stderrDone) return;
        finish();
      };
      const stdoutEnded = (): void => {
        if (stdoutDone) return;
        stdoutDone = true;
        consume(decoder.end());
        finishWhenDrained();
      };
      const stderrEnded = (): void => {
        if (stderrDone) return;
        stderrDone = true;
        finishWhenDrained();
      };
      child.stdout.once('end', stdoutEnded);
      child.stdout.once('close', stdoutEnded);
      child.stderr.once('end', stderrEnded);
      child.stderr.once('close', stderrEnded);
      child.once('exit', (exitCode) => {
        closed = true;
        sawExit = true;
        code = exitCode;
        if (stdoutDone && stderrDone) finish();
        else drainTimer = clock.setTimeout(finish, EXIT_DRAIN_MS);
      });
    },
  );

  return {
    call<T>(method: string, params: unknown, schema: z.ZodType<T>): Promise<T> {
      if (closed) {
        return Promise.reject(new StdioRpcError(`${peer} is not running`, CLIENT_ERROR_CODE));
      }
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, {
          accept: (raw) => {
            const result = schema.safeParse(raw);
            if (result.success) resolve(result.data);
            else {
              reject(
                new StdioRpcError(
                  `the answer did not match its schema: ${result.error.message}`,
                  CLIENT_ERROR_CODE,
                ),
              );
            }
          },
          reject,
        });
        send({ id, method, params });
      });
    },
    notify(method, params) {
      send(params === undefined ? { method } : { method, params });
    },
    onNotification(handler) {
      handlers.push(handler);
    },
    onRequest(method, handler) {
      requestHandlers.set(method, handler);
    },
    exited,
    close(signal) {
      child.kill(signal);
    },
  };
}
