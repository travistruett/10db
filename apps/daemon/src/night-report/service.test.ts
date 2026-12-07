import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestStore } from '@10db/db';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createNightReportService } from './service';

describe('night report service', () => {
  it('writes the missed night, not the night still running, when it catches up before 08:00', async () => {
    const { store, close } = createTestStore();
    onTestFinished(close);
    const dir = mkdtempSync(join(tmpdir(), 'night-report-'));
    onTestFinished(() => {
      rmSync(dir, { recursive: true, force: true });
    });
    const service = createNightReportService({
      db: store.db,
      clock: new ManualClock(new Date(2026, 11, 7, 3, 0)),
      log: silentLogger,
      dir,
      machineLaneCap: () => 2,
    });
    await service.catchUp();
    await service.catchUp();
    expect(readdirSync(dir)).toEqual(['2026-12-05T1900_2026-12-06T0800.md']);
  });
});
