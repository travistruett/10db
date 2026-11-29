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
    [
      "the tree listens, but not on the guest's port",
      'p41\nf12\nn127.0.0.1:4000\n',
      false,
      NO_LISTENER,
    ],
    ['nothing listening, with Docker on', '', true, true],
    ['a wildcard with Docker on', 'p41\nf12\nn*:3000\n', true, BEYOND_LOOPBACK],
    ['a name before any process', 'n127.0.0.1:3000\n', false, UNREADABLE_SOCKETS],
    ['a field it did not ask for', 'p41\nctool\nf12\nn127.0.0.1:3000\n', false, UNREADABLE_SOCKETS],
    ['a name with no port', 'p41\nf12\nn127.0.0.1\n', false, UNREADABLE_SOCKETS],
    ['garbage', 'garbage', false, UNREADABLE_SOCKETS],
    [
      'a UDP socket on every address',
      'p41\nf12\nn127.0.0.1:3000\nf14\nn*:5353\n',
      false,
      BEYOND_LOOPBACK,
    ],
    [
      'a connected UDP socket on loopback',
      'p41\nf12\nn127.0.0.1:3000\nf15\nn127.0.0.1:6000->127.0.0.1:9\n',
      false,
      true,
    ],
    [
      'a process that left the tree, on every address',
      'p41\nf12\nn127.0.0.1:3000\np77\nf3\nn*:4000\n',
      false,
      BEYOND_LOOPBACK,
    ],
    ['only a process that left the tree listens', 'p77\nf3\nn127.0.0.1:4000\n', false, NO_LISTENER],
  ])('%s', (_name, output, docker, expected) => {
    // 41 and 42 are the server's tree, serving port 3000; any other pid may have left the tree.
    const verdict = bindVerdict(output, { tree: new Set([41, 42]), port: 3000, docker });
    expect(verdict.ok ? true : verdict.why).toBe(expected);
  });
});
