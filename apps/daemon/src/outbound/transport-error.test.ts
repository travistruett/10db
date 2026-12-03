import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { isOutboundTransportError } from './transport-error';

describe('isOutboundTransportError', () => {
  it('takes a socket ETIMEDOUT, on the error or its cause, for an outbound failure', () => {
    const socket = Object.assign(new Error('connect ETIMEDOUT'), {
      code: 'ETIMEDOUT',
      syscall: 'connect',
    });
    expect(isOutboundTransportError(socket)).toBe(true);
    expect(isOutboundTransportError(new TypeError('fetch failed', { cause: socket }))).toBe(true);
  });

  it('never takes a timed-out child process for one', () => {
    let thrown: unknown;
    try {
      execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { timeout: 50 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: 'ETIMEDOUT' });
    expect(isOutboundTransportError(thrown)).toBe(false);
    expect(isOutboundTransportError(new Error('wrapped', { cause: thrown }))).toBe(false);

    const bySyscall = Object.assign(new Error('spawn timed out'), {
      code: 'ETIMEDOUT',
      syscall: 'spawn git',
    });
    expect(isOutboundTransportError(bySyscall)).toBe(false);
  });
});
