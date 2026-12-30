import { ResearchRunState, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { RaisedPanel } from '../../shell/raised-panel';
import { fromNow, useNow } from '../../shell/relative';
import { CountHeadings, FindingCounts } from './finding-counts';
import { runLabel } from './run-label';
import { scopeWords } from './run-scope';
import { firstSentence, isReadyToRead, stateWords } from './run-words';
import classes from './report-lists.module.css';

/** Home shows this many reports, plus any older one still waiting to be read. */
const RECENT = 8;

/** The reports Home lists: the newest few, and every report still to read, newest first. */
export function homeReports(runs: readonly ResearchRunDto[]): readonly ResearchRunDto[] {
  return runs.filter((run, i) => i < RECENT || isReadyToRead(run));
}

/** A line of Markdown as plain text: no heading or list marks, emphasis, code ticks or link targets. */
function plainLine(markdown: string): string {
  return (
    markdown
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+\.\s+|>\s*)/, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|`)/g, '')
      // A single * or _ goes only where it wraps a word, so snake_case keeps its underscore.
      .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
      .trim()
  );
}

/** A state's color: a run going is blue, one that failed red, the rest dimmed. */
function stateColor(run: ResearchRunDto): string {
  if (run.state === ResearchRunState.Running) return 'blue';
  return run.state === ResearchRunState.Failed ? 'red' : 'dimmed';
}

function isFiled(run: ResearchRunDto): boolean {
  return run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
}

/** One report in a list: what it found, then what it read and when. */
export interface ReportRow {
  readonly run: ResearchRunDto;
  readonly headline: string;
  readonly meta: readonly string[];
  /** Still to read and not opened yet: a dot leads its title. */
  readonly fresh?: boolean;
}

/**
 * Reports as rows that open them, each with its three numbers at the right under one set of names. A report with
 * something to do or try is bright. One with no findings to count yet (waiting, running, failed) says its state there.
 */
export function ReportRows({
  title,
  rows,
}: {
  /** The list's heading; none where a tab above already names it. */
  readonly title?: string;
  readonly rows: readonly ReportRow[];
}) {
  const now = useNow();
  return (
    <section aria-label="Reports" className={classes['list']}>
      <div className={classes['head']}>
        {title === undefined ? null : (
          <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" mr="auto">
            {title}
          </Text>
        )}
        <CountHeadings />
      </div>
      <RaisedPanel>
        {rows.map(({ run, headline, meta, fresh = false }) => (
          <Link
            key={run.id}
            to="/radar/runs/$runId"
            params={{ runId: run.id }}
            className={classes['row']}
            data-ready={isReadyToRead(run) || undefined}
          >
            {fresh ? <span className={classes['new']} role="img" aria-label="New" /> : null}
            <span className={classes['headline']}>{headline}</span>
            <Text size="xs" c="dimmed" className={classes['meta']} truncate>
              {(run.state === ResearchRunState.CutShort
                ? [...meta, stateWords(run, now)]
                : meta
              ).join(' · ')}
            </Text>
            <div className={classes['state']}>
              {isFiled(run) ? (
                <FindingCounts run={run} />
              ) : (
                <Text size="xs" c={stateColor(run)}>
                  {stateWords(run, now)}
                </Text>
              )}
            </div>
          </Link>
        ))}
      </RaisedPanel>
    </section>
  );
}

/** Home's one list of reports: each leads with what it found (its brief's first sentence), else with its name. */
export function HomeReports({
  runs,
  projects,
  seen,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly seen: ReadonlySet<string>;
}) {
  const now = useNow();
  const names = useTopicNames();
  const rows = runs.map((run) => {
    const label = runLabel(run, names);
    const found = isFiled(run) && run.brief !== null ? plainLine(firstSentence(run.brief)) : '';
    return {
      run,
      headline: found === '' ? label : found,
      meta: [
        ...(found === '' || found === label ? [] : [label]),
        scopeWords(run, projects),
        fromNow(run.startedAt, now),
      ],
      fresh: isReadyToRead(run) && !seen.has(run.id),
    };
  });
  return <ReportRows title="Reports" rows={rows} />;
}
