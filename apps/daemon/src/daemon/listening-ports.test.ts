import { describe, expect, it } from 'vitest';
import { LsofUnreadableError } from '../lsof';
import { listenersFrom } from './listening-ports';

describe('listenersFrom', () => {
  it('reads each listener with its working directory and throws on a name that is not host:port', () => {
    expect(
      listenersFrom('p5\ncnode\nn127.0.0.1:3000\nn[::1]:3001\n', 'p5\nfcwd\nn/work\n'),
    ).toEqual([
      { pid: 5, port: 3000, host: '127.0.0.1', cwd: '/work', command: 'node' },
      { pid: 5, port: 3001, host: '[::1]', cwd: '/work', command: 'node' },
    ]);
    expect(() => listenersFrom('p5\ncnode\nnsecret-name\n', '')).toThrow(LsofUnreadableError);
    expect(() => listenersFrom('p5\ncnode\nnsecret-name\n', '')).not.toThrow(/secret-name/);
  });
});
