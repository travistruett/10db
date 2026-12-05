import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NightReportDto, NightReportQuery } from '@10db/contracts';
import { readNightReportInputs, type DbReader } from '@10db/db';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import { computeNightReport } from './compute';
import { localStamp, renderMarkdown } from './markdown';
import { resolveWindow } from './window';

export interface NightReportService {
  /** Computes the report for the window the query names and saves its Markdown under the reports folder. */
  report(query: NightReportQuery): Promise<NightReportDto>;
}

export interface NightReportDeps {
  readonly db: DbReader;
  readonly clock: Clock;
  readonly log: Logger;
  /** Where the Markdown files go. */
  readonly dir: string;
  /** The Mac's running-lane limit, read for each report. */
  readonly machineLaneCap: () => number;
}

/** `2026-12-05T0800`, local time, safe in a file name. */
const fileStamp = (date: Date): string => localStamp(date).replace(' ', 'T').replace(':', '');

export function createNightReportService(deps: NightReportDeps): NightReportService {
  return {
    async report(query) {
      const now = deps.clock.now();
      const window = resolveWindow(query, now);
      const inputs = readNightReportInputs(deps.db, {
        since: window.since.toISOString(),
        until: window.until.toISOString(),
      });
      const computed = computeNightReport(inputs, window, deps.machineLaneCap());
      const markdown = renderMarkdown(computed, window);
      let path: string | null = join(
        deps.dir,
        `${fileStamp(window.since)}_${fileStamp(window.until)}.md`,
      );
      try {
        await mkdir(deps.dir, { recursive: true });
        await writeFile(path, markdown, 'utf8');
      } catch (error) {
        // The report is still the answer; a full disk or a missing folder only costs the saved copy.
        deps.log.error({ err: error }, 'could not save the night report');
        path = null;
      }
      return {
        since: window.since.toISOString(),
        until: window.until.toISOString(),
        generatedAt: now.toISOString(),
        projects: [...computed.projects],
        constraint: computed.constraint,
        notes: [...computed.notes],
        markdown,
        path,
      };
    },
  };
}
