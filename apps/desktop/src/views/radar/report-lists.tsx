import { ResearchRunState, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Badge, Box, Group, Text } from '@mantine/core';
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

/** A state badge's color: a run going is blue, one that failed red, the rest gray. */
function stateColor(run: ResearchRunDto): string {
  if (run.state === ResearchRunState.Running) return 'blue';
  return run.state === ResearchRunState.Failed ? 'red' : 'gray';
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
  return (
    <section aria-labelledby="radar-reports">
      <Text
        id="radar-reports"
        mb={8}
        fz={14}
        fw={600}
        c="var(--mantine-color-bright)"
        component="h2"
      >
        Reports
      </Text>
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
                {/* New has its own slot, so Act and Try start at one place whether or not it shows. */}
                <Box w={fresh || ready ? 38 : 0} style={{ flex: 'none' }}>
                  {fresh ? (
                    <Badge size="xs" variant="filled" tt="none">
                      New
                    </Badge>
                  ) : null}
                </Box>
                {ready ? (
                  <FindingPills act={run.openAct} tryCount={run.openTry} />
                ) : (
                  <Badge size="xs" variant="light" color={stateColor(run)} tt="none">
                    {stateWords(run, now)}
                  </Badge>
                )}
              </Group>
            </Link>
          );
        })}
      </RaisedPanel>
    </section>
  );
}
