import { writeFileSync } from 'node:fs';
import { AppUrl } from '@10db/contracts';
import { beforeEach, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { createProcessLedger, LedgerKind, type ProcessRow } from '../sandbox';
import { holdsPort, type PortHeldReaders } from './port-held';

// Value: protects=a share's door reaches only the app 10db started, never another program on this Mac that took its
// port; fails_when=a listener outside the app's processes, an unreadable port or a refused container counts as the
// app; why_new=core: security, the port a stranger's requests are sent to; no_claim=lsof and ps report every listener.

const APP = 500;
const row = (pid: number, ppid: number, startedAt = 'then'): ProcessRow => ({
  pid,
  ppid,
  pgid: pid,
  startedAt,
});
// The start command, its server and the server's worker; and a program of the builder's.
const table = [row(1, 0), row(APP, 1), row(501, APP), row(502, 501), row(900, 1)];

let ledgerPath: string;
beforeEach(() => {
  ledgerPath = createProcessLedger(tempDir('ledger').path, process.pid, LedgerKind.Preview);
  writeFileSync(
    ledgerPath,
    JSON.stringify({ version: 1, members: [{ pid: APP, startedAt: 'then', pgid: APP }] }),
  );
});

const readers = (
  pids: readonly number[] | null,
  rows: readonly ProcessRow[] = table,
): PortHeldReaders => ({
  listeners: () =>
    pids === null
      ? Promise.reject(new Error('lsof'))
      : Promise.resolve(pids.map((pid) => ({ pid }))),
  table: () => Promise.resolve(rows),
});
const appUrl = AppUrl.parse('http://127.0.0.1:4100');

it('says a port is held only when all that listens on it is the app', async () => {
  const lease = { appUrl, ledgerPath };
  const held = (pids: readonly number[] | null, rows?: readonly ProcessRow[]) =>
    holdsPort(lease, readers(pids, rows));

  await expect(held([502])).resolves.toBe(true);
  await expect(held([APP, 501])).resolves.toBe(true);
  // Another program beside it, or in its place, or the pid used again after the app ended.
  await expect(held([502, 900])).resolves.toBe(false);
  await expect(held([900])).resolves.toBe(false);
  await expect(held([APP], [row(1, 0), row(APP, 1, 'later')])).resolves.toBe(false);
  // Nothing listening, and nothing readable.
  await expect(held([])).resolves.toBe(false);
  await expect(held(null)).resolves.toBe(false);

  // A container is judged by its own proof, and a refused or missing one is never read from the processes.
  const own = readers([502]);
  await expect(
    holdsPort({ appUrl, ledgerPath, holdsPublisher: () => Promise.resolve(false) }, own),
  ).resolves.toBe(false);
  await expect(holdsPort({ appUrl, ledgerPath, publisherRefused: true }, own)).resolves.toBe(false);
  await expect(holdsPort({ appUrl, ledgerPath: null }, own)).resolves.toBe(false);
});
