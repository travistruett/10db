import { describe, expect, it } from 'vitest';
import { BEYOND_LOOPBACK, bindVerdict, NO_LISTENER, UNREADABLE_SOCKETS } from './bind-check';

describe('bindVerdict', () => {
  it.each<[string, string, boolean, true | string]>([
    ['IPv4 loopback', 'p41\nf12\nn127.0.0.1:3000\n', false, true],
    ['IPv6 loopback', 'p41\nf12\nn[::1]:3000\n', false, true],
    [
      'both loopbacks, two processes',
      'p41\nf12\nn127.0.0.1:3000\np42\nf9\nn[::1]:3001\n',
      false,
      true,
    ],
    ['every IPv4 address', 'p41\nf12\nn*:3000\n', false, BEYOND_LOOPBACK],
    ['a LAN address', 'p41\nf12\nn192.168.1.20:3000\n', false, BEYOND_LOOPBACK],
    ['the IPv6 wildcard', 'p41\nf12\nn[::]:3000\n', false, BEYOND_LOOPBACK],
    [
      'a loopback beside a wildcard',
      'p41\nf12\nn127.0.0.1:3000\nf13\nn*:3001\n',
      false,
      BEYOND_LOOPBACK,
    ],
    ['nothing listening', '', false, NO_LISTENER],
    ['nothing listening, with Docker on', '', true, true],
    ['a wildcard with Docker on', 'p41\nf12\nn*:3000\n', true, BEYOND_LOOPBACK],
    ['a name before any process', 'n127.0.0.1:3000\n', false, UNREADABLE_SOCKETS],
    ['a field it did not ask for', 'p41\nctool\nf12\nn127.0.0.1:3000\n', false, UNREADABLE_SOCKETS],
    ['a name with no port', 'p41\nf12\nn127.0.0.1\n', false, UNREADABLE_SOCKETS],
    ['garbage', 'garbage', false, UNREADABLE_SOCKETS],
  ])('%s', (_name, output, docker, expected) => {
    const verdict = bindVerdict(output, docker);
    expect(verdict.ok ? true : verdict.why).toBe(expected);
  });
});
