import type { Readable } from 'node:stream';
import { z } from 'zod';
import { systemClock } from '../clock';

const MAX_LENGTH = 256;
/** A token with at least 256 bits in URL-safe characters. */
const WindowToken = z.string().regex(/^[A-Za-z0-9_-]{43,256}$/);

/** No window token came over stdin. The message never holds what did come. */
export class WindowTokenError extends Error {
  override readonly name = 'WindowTokenError';
}

/**
 * Reads the window's token, the first line the app writes to stdin. Rejects on EOF, a bad line or the deadline.
 *
 * It listens from the moment it is called, so call it before stdin flows or in the same tick: a line that arrives
 * with nobody listening is lost. It leaves stdin flowing, so the end of input, which means the app is gone, is
 * still seen.
 */
export function readWindowToken(stdin: Readable, deadlineMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let read = '';
    const settle = (): void => {
      deadline.cancel();
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.off('error', onError);
      stdin.resume();
    };
    const refuse = (problem: string): void => {
      settle();
      reject(new WindowTokenError(problem));
    };
    const onData = (chunk: Buffer | string): void => {
      read += chunk.toString();
      const end = read.indexOf('\n');
      if (end === -1 && read.length <= MAX_LENGTH) return;
      const token = WindowToken.safeParse(end === -1 ? read : read.slice(0, end));
      if (!token.success) {
        refuse('the first line on stdin is not a window token');
        return;
      }
      settle();
      resolve(token.data);
    };
    const onEnd = (): void => {
      refuse('stdin ended before the window token came');
    };
    const onError = (): void => {
      refuse('stdin failed before the window token came');
    };
    const deadline = systemClock.setTimeout(() => {
      refuse(`no window token came on stdin within ${String(deadlineMs / 1000)} s`);
    }, deadlineMs);
    stdin.on('data', onData);
    stdin.once('end', onEnd);
    stdin.once('error', onError);
  });
}
