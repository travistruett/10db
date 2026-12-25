import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import type { Logger } from '../log';
import { stopLoginProcess } from './login-stop';
import { createStdioRpc, type StdioChild, type StdioRpc } from './stdio-rpc';
import type { Clock } from '../clock';

export type CodexSpawn = (codexPath: string, env: Readonly<Record<string, string>>) => StdioChild;

/** The JSON-RPC client of a `codex app-server` child. `secrets` never appear in an error it raises. */
export function createCodexRpc(
  child: StdioChild,
  log: Pick<Logger, 'warn'>,
  secrets?: readonly string[],
): StdioRpc {
  return createStdioRpc(child, log, 'codex app-server', undefined, secrets);
}

/** Stops an app-server's child and resolves once it has exited, as `stopLoginProcess` stops a sign-in's. */
export function stopRpc(rpc: StdioRpc, clock: Clock): Promise<void> {
  return stopLoginProcess(
    {
      kill: (signal) => {
        rpc.close(signal);
      },
      exited: rpc.exited,
    },
    clock,
  );
}

/**
 * Runs the real `codex app-server`; its environment is exactly `env`. A program that cannot start
 * is reported as an exit with a null code and the reason on stderr, like any other end.
 */
export const spawnAppServer: CodexSpawn = (codexPath, env) => {
  const child = spawn(codexPath, ['app-server', '--stdio', '--strict-config'], {
    env: { ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  child.stdout.pipe(stdout, { end: false });
  child.stderr.pipe(stderr, { end: false });
  child.stdout.once('end', () => stdout.end());
  child.stderr.once('end', () => stderr.end());
  const listeners: ((code: number | null) => void)[] = [];
  let ended = false;
  const end = (code: number | null): void => {
    if (ended) return;
    ended = true;
    for (const listener of listeners) listener(code);
  };
  child.on('exit', end);
  child.on('error', (error: NodeJS.ErrnoException) => {
    stderr.write(`${error.code ?? 'error'}: ${error.message}\n`, () => {
      stdout.end();
      stderr.end();
      end(null);
    });
  });
  return {
    pid: child.pid,
    stdin: child.stdin,
    stdout,
    stderr,
    kill: (signal) => child.kill(signal),
    once: (_event, listener) => {
      listeners.push(listener);
      return child;
    },
  };
};
