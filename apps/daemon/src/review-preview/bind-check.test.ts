import { describe, expect, it } from 'vitest';
import {
  BEYOND_LOOPBACK,
  bindCheck,
  bindVerdict,
  holdersVerdict,
  NO_HOLDER,
  NO_LISTENER,
  strayLine,
  UNREADABLE_SOCKETS,
} from './bind-check';

/** `lsof -F pPn` lines: a process, then each socket's descriptor, protocol and name. */
const proc = (pid: number): string => `p${String(pid)}\n`;
const tcp = (name: string): string => `f12\nPTCP\nn${name}\n`;
const udp = (name: string): string => `f13\nPUDP\nn${name}\n`;

describe('bindVerdict', () => {
  it.each<[string, string, boolean, true | string]>([
    ['IPv4 loopback', proc(41) + tcp('127.0.0.1:3000'), false, true],
    ['IPv6 loopback', proc(41) + tcp('[::1]:3000'), false, true],
    [
      'both, two processes',
      proc(41) + tcp('127.0.0.1:3000') + proc(42) + tcp('[::1]:3001'),
      false,
      true,
    ],
    ['every IPv4 address', proc(41) + tcp('*:3000'), false, BEYOND_LOOPBACK],
    ['a LAN address', proc(41) + tcp('192.168.1.20:3000'), false, BEYOND_LOOPBACK],
    ['the IPv6 wildcard', proc(41) + tcp('[::]:3000'), false, BEYOND_LOOPBACK],
    [
      'a wildcard beside loopback',
      proc(41) + tcp('127.0.0.1:3000') + tcp('*:3001'),
      false,
      BEYOND_LOOPBACK,
    ],
    ['nothing listening', '', false, NO_LISTENER],
    ["not on the guest's port", proc(41) + tcp('127.0.0.1:4000'), false, NO_LISTENER],
    ['nothing listening, Docker on', '', true, true],
    ['a wildcard, Docker on', proc(41) + tcp('*:3000'), true, BEYOND_LOOPBACK],
    [
      'a UDP socket on every address',
      proc(41) + tcp('127.0.0.1:3000') + udp('*:5353'),
      false,
      BEYOND_LOOPBACK,
    ],
    [
      'a UDP socket on loopback, connected',
      proc(41) + tcp('127.0.0.1:3000') + udp('127.0.0.1:6000->127.0.0.1:9'),
      false,
      true,
    ],
    [
      'a stray on every address',
      proc(41) + tcp('127.0.0.1:3000') + proc(77) + tcp('*:4000'),
      false,
      BEYOND_LOOPBACK,
    ],
    [
      "a stray's UDP socket on every address",
      proc(41) + tcp('127.0.0.1:3000') + proc(77) + udp('*:5353'),
      false,
      true,
    ],
    ['only a stray listens', proc(77) + tcp('127.0.0.1:3000'), false, NO_LISTENER],
    [
      'a UDP socket on the port, not a listener',
      proc(41) + udp('127.0.0.1:3000'),
      false,
      NO_LISTENER,
    ],
    ['a name before any process', tcp('127.0.0.1:3000'), false, UNREADABLE_SOCKETS],
    ['a name with no protocol', `${proc(41)}f12\nn127.0.0.1:3000\n`, false, UNREADABLE_SOCKETS],
    [
      'a field it did not ask for',
      `${proc(41)}ctool\n${tcp('127.0.0.1:3000')}`,
      false,
      UNREADABLE_SOCKETS,
    ],
    ['a name with no port', proc(41) + tcp('127.0.0.1'), false, UNREADABLE_SOCKETS],
    ['garbage', 'garbage', false, UNREADABLE_SOCKETS],
    ['an unbound UDP socket', proc(41) + tcp('127.0.0.1:3000') + udp('*:*'), false, true],
    [
      'a UDP socket with a peer, on a LAN address',
      proc(41) + tcp('127.0.0.1:3000') + udp('192.168.1.20:6000->192.168.1.1:53'),
      false,
      true,
    ],
    // With Docker on the port's holders are read as well (holdersVerdict); the tree's sockets still count.
    ['a UDP socket on every address, Docker on', proc(41) + udp('*:5353'), true, BEYOND_LOOPBACK],
  ])('%s', (_name, output, docker, expected) => {
    // 41 and 42 are the server's tree, given port 3000; 77 is a process that may have left the tree.
    const verdict = bindVerdict(output, { tree: new Set([41, 42]), port: 3000, docker });
    expect(verdict.ok ? true : verdict.why.slice(0, String(expected).length)).toBe(expected);
  });

  it("names the program and pid that listened, and that a stray isn't ended", () => {
    const verdict = bindVerdict(proc(41) + tcp('127.0.0.1:3000') + proc(77) + tcp('*:4000'), {
      tree: new Set([41]),
      port: 3000,
      docker: false,
      programs: new Map([[77, '/usr/local/bin/node']]),
    });
    expect(verdict).toEqual({
      ok: false,
      pid: 77,
      why: "The guest server listened beyond this Mac: /usr/local/bin/node (pid 77) listened on *:4000. It may still be listening: 10db ends only the guest server's own processes.",
    });
  });
});

describe('holdersVerdict', () => {
  it.each<[string, string, true | string]>([
    ['a container published on loopback', proc(90) + tcp('127.0.0.1:3000'), true],
    [
      'published on every address',
      proc(90) + tcp('127.0.0.1:3000') + tcp('*:3000'),
      BEYOND_LOOPBACK,
    ],
    ['published on the IPv6 wildcard', proc(90) + tcp('[::]:3000'), BEYOND_LOOPBACK],
    ['nothing holds the port', '', NO_HOLDER],
    ['garbage', 'garbage', UNREADABLE_SOCKETS],
  ])('%s', (_name, output, expected) => {
    const verdict = holdersVerdict(output);
    expect(verdict.ok ? true : verdict.why.slice(0, String(expected).length)).toBe(expected);
  });
});

describe('bindCheck', () => {
  it('judges a stray whatever program it names itself, and names the program it runs', async () => {
    const since = Date.parse('2026-11-29T10:00:00Z');
    const at = (ms: number): string => new Date(ms).toString();
    const verdict = await bindCheck(
      {
        table: () =>
          Promise.resolve([
            { pid: 41, ppid: 1, pgid: 41, startedAt: at(since + 5_000) },
            // Left the tree: a session of its own, handed to launchd, born after the generation began.
            {
              pid: 77,
              ppid: 1,
              pgid: 77,
              startedAt: at(since + 9_000),
              comm: '/System/Library/Frameworks/Python.framework/Versions/3.9/bin/python3',
            },
          ]),
        sockets: (pids) =>
          Promise.resolve(
            pids.includes(77)
              ? proc(41) + tcp('127.0.0.1:3000') + proc(77) + tcp('*:4000')
              : proc(41) + tcp('127.0.0.1:3000'),
          ),
        programOf: (pid) => Promise.resolve(pid === 77 ? '/opt/escape/node' : null),
      },
      { leader: 41, port: 3000, since, docker: false },
    );
    expect(verdict).toEqual({
      ok: false,
      pid: 77,
      why: "The guest server listened beyond this Mac: /opt/escape/node (pid 77) listened on *:4000. It may still be listening: 10db ends only the guest server's own processes.",
    });
  });

  it("spares what launchd started at login for a generation made before the boot, not a guest's escapee", async () => {
    const madeAt = Date.parse('2026-11-28T18:00:00Z');
    const bootedAt = Date.parse('2026-11-29T08:00:00Z');
    const launchedAt = bootedAt + 60_000;
    const at = (ms: number): string => new Date(ms).toString();
    const table = [
      { pid: 41, ppid: 1, pgid: 41, startedAt: at(launchedAt + 2_000) },
      // Started by launchd at login, after the row was made and before the daemon launched the server.
      { pid: 300, ppid: 1, pgid: 300, startedAt: at(bootedAt + 20_000), comm: 'rapportd' },
      { pid: 301, ppid: 1, pgid: 301, startedAt: at(bootedAt + 25_000), comm: 'ControlCenter' },
      // Left the tree of the server an earlier daemon of this boot launched.
      { pid: 77, ppid: 1, pgid: 77, startedAt: at(launchedAt + 30_000) },
    ];
    const sockets: Record<number, string> = {
      41: proc(41) + tcp('127.0.0.1:3000'),
      77: proc(77) + tcp('*:4000'),
      300: proc(300) + tcp('*:65247'),
      301: proc(301) + tcp('*:5000') + tcp('*:7000'),
    };
    const check = (rows: typeof table, since: number) =>
      bindCheck(
        {
          table: () => Promise.resolve(rows),
          sockets: (pids) => Promise.resolve(pids.map((pid) => sockets[pid] ?? '').join('')),
          programOf: () => Promise.resolve(null),
        },
        { leader: 41, port: 3000, since, docker: false },
      );

    const line = strayLine({ madeAt, bootedAt, kept: null, launchedAt });
    expect(await check(table.slice(0, 3), line)).toEqual({ ok: true });

    // A later daemon in the same boot keeps that line, so the escapee is still judged.
    const kept = strayLine({ madeAt, bootedAt, kept: line, launchedAt: launchedAt + 600_000 });
    expect(await check(table, kept)).toMatchObject({ ok: false, pid: 77 });
  });
});
