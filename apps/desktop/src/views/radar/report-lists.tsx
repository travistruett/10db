import { ResearchRunState, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Box, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { RaisedPanel } from '../../shell/raised-panel';
import { fromNow, useNow } from '../../shell/relative';
import { FindingPills } from './finding-pills';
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

function isFiled(run: ResearchRunDto): boolean {
  return run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
}

/**
 * Home's one list of reports. A row leads with what the report found (its brief's first sentence), then what it
 * read and where, dimmed. A report still to read is bright, marked New until opened, with its open findings
 * at the right.
 */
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
  const toRead = runs.filter(isReadyToRead).length;
  return (
    <section aria-labelledby="radar-reports">
      <Group mb={8} gap="xs" align="baseline">
        <Text
          id="radar-reports"
          fz={14}
          fw={600}
          c="var(--mantine-color-bright)"
          component="h2"
          m={0}
        >
          Reports
        </Text>
        {toRead === 0 ? null : (
          <Text fz={12} c="dimmed">
            {`${String(toRead)} to read`}
          </Text>
        )}
      </Group>
      <RaisedPanel>
        {runs.map((run) => {
          const label = runLabel(run, names);
          const filed = isFiled(run);
          const found = filed && run.brief !== null ? plainLine(firstSentence(run.brief)) : '';
          const headline = found === '' ? label : found;
          const ready = isReadyToRead(run);
          const fresh = ready && !seen.has(run.id);
          const meta = [
            headline === label ? null : label,
            scopeWords(run, projects),
            fromNow(run.startedAt, now),
          ].filter((part): part is string => part !== null);
          return (
            <Link
              key={run.id}
              to="/radar/runs/$runId"
              params={{ runId: run.id }}
              className={classes['row']}
              data-ready={ready || undefined}
            >
              <Box style={{ minWidth: 0 }}>
                <Text size="sm" className={classes['headline']} truncate>
                  {headline}
                </Text>
                <Text size="xs" c="dimmed" truncate>
                  {meta.join(' · ')}
                </Text>
              </Box>
              <Group gap={8} wrap="nowrap">
                {fresh ? (
                  <Text size="xs" c="var(--mantine-primary-color-filled)" fw={500}>
                    New
                  </Text>
                ) : null}
                {ready ? (
                  <FindingPills act={run.openAct} tryCount={run.openTry} />
                ) : (
                  <Text size="xs" c="dimmed">
                    {stateWords(run, now)}
                  </Text>
                )}
              </Group>
            </Link>
          );
        })}
      </RaisedPanel>
    </section>
  );
}
