import {
  ReportWindowKind,
  type ReportDto,
  type ReportQuery,
  type ReportReadDto,
  type ReportReadInput,
} from '@10db/contracts';
import {
  getReportLastRead,
  readMorningInputs,
  readWatchpointReadings,
  setReportLastRead,
} from '@10db/db';
import type { Clock } from '../clock';
import { morningSections } from '../night-report';
import type { StateStore } from '../events';
import { groupReadings } from './group-readings';

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;

export interface ReportService {
  /** What changed in the window: watchpoint readings, and the night report's sections over the same window. */
  report(query: ReportQuery): ReportDto;
  /** Marks the Report read up to the end of the window it showed, so the since-read window starts again from there. */
  markRead(input: ReportReadInput): ReportReadDto;
}

export interface ReportDeps {
  readonly state: Pick<StateStore, 'db' | 'write'>;
  readonly clock: Clock;
}

export function createReportService(deps: ReportDeps): ReportService {
  return {
    report(query) {
      const until = deps.clock.now();
      const lastReadAt = getReportLastRead(deps.state.db);
      const since = (() => {
        switch (query.window) {
          case ReportWindowKind.Day:
            return new Date(until.getTime() - DAY_MS);
          case ReportWindowKind.Week:
            return new Date(until.getTime() - WEEK_DAYS * DAY_MS);
          // Before the builder has ever read it, the window is the last day: a week of news reads as a backlog.
          case ReportWindowKind.SinceRead:
            return new Date(
              Math.min(
                lastReadAt === null ? until.getTime() - DAY_MS : Date.parse(lastReadAt),
                until.getTime(),
              ),
            );
        }
      })();
      const window = { since: since.toISOString(), until: until.toISOString() };
      const inputs = readMorningInputs(deps.state.db, window);
      const sections = morningSections(inputs);
      const names = new Map(inputs.projects.map((p) => [p.id, p.name]));
      const watchpoints = groupReadings(
        readWatchpointReadings(deps.state.db, window),
        window,
        (id) => names.get(id) ?? id,
      );
      const listed = watchpoints.reduce((n, g) => n + g.listed.length, 0);
      const routine = watchpoints.reduce((n, g) => n + g.additive.length, 0);
      return {
        window: query.window,
        ...window,
        lastReadAt,
        counts: {
          decisions: sections.decisionsNeeded.length + sections.setupHealth.length,
          worthKnowing:
            listed +
            sections.assumptions.length +
            sections.skipped.length +
            sections.settingsChanged.length,
          routine,
        },
        decisions: sections.decisionsNeeded,
        setupHealth: sections.setupHealth,
        watchpoints,
        assumptions: sections.assumptions,
        skipped: sections.skipped,
        settingsChanged: sections.settingsChanged,
        accounts: sections.accounts,
      };
    },
    markRead(input) {
      const now = deps.clock.now().getTime();
      const previous = getReportLastRead(deps.state.db);
      // Never past now, and never back before an earlier read.
      const lastReadAt = new Date(
        Math.max(
          Math.min(Date.parse(input.until), now),
          previous === null ? 0 : Date.parse(previous),
        ),
      ).toISOString();
      deps.state.write((ctx) => {
        setReportLastRead(ctx, lastReadAt);
      });
      return { lastReadAt };
    },
  };
}
