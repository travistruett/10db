import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NightReportDto, NightReportQuery } from '@10db/contracts';
import { hasPostedAppNotice, readNightReportInputs, type DbReader } from '@10db/db';
import type { Clock } from '../clock';
import { CardTier, type InboxService } from '../inbox';
import { morningNotice } from './morning-notice';
import type { Logger } from '../log';
import { computeNightReport } from './compute';
import { localStamp, renderMarkdown } from './markdown';
import { lastNightEnd, NIGHT_STARTS_HOUR, resolveWindow } from './window';

export interface NightReportService {
  /**
   * Computes the report for the window the query names; with `save` it also writes the Markdown under the
   * reports folder and posts one notice, in Activity, that says what the morning needs and names the file.
   */
  report(query: NightReportQuery): Promise<NightReportDto>;
  /** Writes the last night's report when its file is missing: the daemon was down at 08:00. */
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
  /** Where the morning's notice goes: Activity, which never counts, badges or pushes. */
  readonly notice: InboxService['notice'];
}

/** `2026-12-05T0800`, local time, safe in a file name. */
const fileStamp = (date: Date): string => localStamp(date).replace(' ', 'T').replace(':', '');

/** The key of a window's notice: the same window posts once. */
const noticeKey = (window: { since: Date; until: Date }): string =>
  `night-report:${fileStamp(window.since)}_${fileStamp(window.until)}`;

export function createNightReportService(deps: NightReportDeps): NightReportService {
  const fileFor = (window: { since: Date; until: Date }): string =>
    join(deps.dir, `${fileStamp(window.since)}_${fileStamp(window.until)}.md`);
  const service: NightReportService = {
    async catchUp() {
      const until = lastNightEnd(deps.clock.now());
      const since = new Date(until);
      since.setDate(since.getDate() - 1);
      since.setHours(NIGHT_STARTS_HOUR, 0, 0, 0);
      const exists = await access(fileFor({ since, until })).then(
        () => true,
        () => false,
      );
      // A report whose notice never posted (the post failed after the file was written) posts it now.
      if (!exists || !hasPostedAppNotice(deps.db, noticeKey({ since, until })))
        await service.report({ save: 'true' });
    },
    async report(query) {
      const now = deps.clock.now();
      const window = resolveWindow(query, now);
      const inputs = readNightReportInputs(deps.db, {
        since: window.since.toISOString(),
        until: window.until.toISOString(),
      });
      const computed = computeNightReport(inputs, window, deps.machineLaneCap());
      const markdown = renderMarkdown(computed, window);
      let path: string | null = null;
      if (query.save === 'true') {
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
      const dto: NightReportDto = {
        since: window.since.toISOString(),
        until: window.until.toISOString(),
        generatedAt: now.toISOString(),
        projects: [...computed.projects],
        assumptions: computed.assumptions,
        decisionsNeeded: computed.decisionsNeeded,
        setupHealth: computed.setupHealth,
        skipped: computed.skipped,
        accounts: computed.accounts,
        constraint: computed.constraint,
        notes: [...computed.notes],
        markdown,
        path,
      };
      // Each window posts under its own key, once, so a saved report of another window never shadows a morning's.
      if (query.save === 'true' && !hasPostedAppNotice(deps.db, noticeKey(window)))
        deps.notice({
          tier: CardTier.Notice,
          projectId: null,
          taskId: null,
          ...morningNotice(dto, noticeKey(window)),
        });
      return dto;
    },
  };
  return service;
}
