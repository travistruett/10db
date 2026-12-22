import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NightReportDto, NightReportQuery } from '@10db/contracts';
import { readNightReportInputs, type DbReader } from '@10db/db';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import { computeNightReport } from './compute';
import { localStamp, renderMarkdown } from './markdown';
import { readReviewRoundsReport } from './review-rounds';
import { readStoppedRunsReport } from './stopped-runs';
import {
  lastNightEnd,
  nightEndingAt,
  resolveWindow,
  scheduledNightEnd,
  type ReportWindow,
} from './window';

export interface NightReportService {
  /**
   * Computes the report for the window the query names; with `save` it also writes the Markdown under the
   * reports folder. The builder reads the rolling Report in the Inbox; this file is for the CLI and for keeping.
   */
  report(query: NightReportQuery): Promise<NightReportDto>;
  /** Saves the report of the night ending at 08:00 this morning: the 08:00 job. */
  saveMorningReport(): Promise<void>;
  /** Writes the last ended night's report when its file is missing: the daemon was down at 08:00. */
  catchUp(): Promise<void>;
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
  const fileFor = (window: ReportWindow): string =>
    join(deps.dir, `${fileStamp(window.since)}_${fileStamp(window.until)}.md`);

  const build = async (window: ReportWindow, save: boolean): Promise<NightReportDto> => {
    const now = deps.clock.now();
    const inputs = readNightReportInputs(deps.db, {
      since: window.since.toISOString(),
      until: window.until.toISOString(),
    });
    const computed = computeNightReport(inputs, window, deps.machineLaneCap());
    const reviewRounds = readReviewRoundsReport(deps.db);
    const stoppedRuns = readStoppedRunsReport(deps.db, now);
    const markdown = renderMarkdown({ ...computed, reviewRounds, stoppedRuns }, window);
    let path: string | null = null;
    if (save) {
      path = fileFor(window);
      try {
        await mkdir(deps.dir, { recursive: true });
        await writeFile(path, markdown, 'utf8');
      } catch (error) {
        // The report is still the answer; a full disk or a missing folder only costs the saved copy.
        deps.log.error({ err: error }, 'could not save the night report');
        path = null;
      }
    }
    return {
      since: window.since.toISOString(),
      until: window.until.toISOString(),
      generatedAt: now.toISOString(),
      projects: [...computed.projects],
      assumptions: computed.assumptions,
      decisionsNeeded: computed.decisionsNeeded,
      setupHealth: computed.setupHealth,
      skipped: computed.skipped,
      settingsChanged: computed.settingsChanged,
      accounts: computed.accounts,
      reviewRounds,
      stoppedRuns,
      constraint: computed.constraint,
      notes: [...computed.notes],
      markdown,
      path,
    };
  };

  // The saved nights name their window outright: the default window runs only to now before 08:00.
  return {
    async catchUp() {
      const window = nightEndingAt(lastNightEnd(deps.clock.now()));
      const exists = await access(fileFor(window)).then(
        () => true,
        () => false,
      );
      if (!exists) await build(window, true);
    },
    async saveMorningReport() {
      await build(nightEndingAt(scheduledNightEnd(deps.clock.now())), true);
    },
    async report(query) {
      return build(resolveWindow(query, deps.clock.now()), query.save === 'true');
    },
  };
}
