import { expect, it } from 'vitest';
import type { Listener } from '../folders';
import type { ProcessRow } from '../sandbox';
import { leftServers } from './left-server';

// Value: protects=10db signals a listener on an app's port only when the copy's start command must have left it;
// fails_when=a server of the builder's, an older one or one working elsewhere is named; why_new=core: a pure rule that
// decides which processes are ended; no_claim=ps and lsof report every process and folder.

const FOLDER = '/copies/one';
const OLD = 'Thu Dec 24 08:00:00 2026';
const START = 'Thu Dec 24 09:00:00 2026';
const NEW = 'Thu Dec 24 09:00:01 2026';
const row = (pid: number, ppid: number, startedAt = NEW, pgid = pid): ProcessRow => ({
  pid,
  ppid,
  pgid,
  startedAt,
});
const left = (
  rows: readonly ProcessRow[],
  listener: Partial<Listener> = {},
  since = Date.parse(START),
): number[] => [
  ...leftServers({
    rows: [row(1, 0, OLD), ...rows],
    since,
    listeners: [
      { pid: 50, port: 4100, host: '127.0.0.1', cwd: FOLDER, command: 'node', ...listener },
    ],
    port: 4100,
    folder: FOLDER,
  }),
];

it('names a listener only when the start command must have left it', () => {
  expect(left([row(50, 1)])).toEqual([50]);
  expect(left([row(50, 1, START)], { cwd: `${FOLDER}/web` })).toEqual([50]);
  // `npm start` detached: launchd has npm, and the server is below it in its group.
  expect(left([row(40, 1), row(50, 40, NEW, 40)])).toEqual([50]);

  // Another port, another folder, one whose name only begins the same, and one that can't be read.
  expect(left([row(50, 1)], { port: 4101 })).toEqual([]);
  expect(left([row(50, 1)], { cwd: '/' })).toEqual([]);
  expect(left([row(50, 1)], { cwd: `${FOLDER}-two` })).toEqual([]);
  expect(left([row(50, 1)], { cwd: null })).toEqual([]);
  // Running before the command, or under a terminal or a process manager that was.
  expect(left([row(50, 1, OLD)])).toEqual([]);
  expect(left([row(40, 1, OLD), row(50, 40)])).toEqual([]);
  // In a group with something older, which a stop would signal too.
  expect(left([row(30, 1, OLD, 30), row(50, 1, NEW, 30)])).toEqual([]);
  // Gone from the reading, under a parent it lacks, a start time that can't be read, and a command's never read.
  expect(left([])).toEqual([]);
  expect(left([row(50, 40)])).toEqual([]);
  expect(left([row(50, 1, 'unreadable')])).toEqual([]);
  expect(left([row(50, 1)], {}, Number.NaN)).toEqual([]);
});
