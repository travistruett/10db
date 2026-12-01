import type { ProjectId, ProjectViewDto, ResearchRunDto } from '@10db/contracts';
import { ResearchRunState } from '@10db/contracts';
import { Badge, Group, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { RaisedPanel } from '../../shell/raised-panel';
import { fromNow, useNow } from '../../shell/relative';
import { scopeWords } from './run-scope';
import classes from './run-list.module.css';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { runLabel } from './run-label';
import { firstSentence, openWords, stateWords } from './run-words';

function RunRow({
  run,
  projects,
  filter,
  fresh,
  showState,
}: {
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
  readonly fresh: boolean;
  /** One-off checks end in their state; a report to read ends in what is open. */
  readonly showState: boolean;
}) {
  const now = useNow();
  const name = runLabel(run, useTopicNames());
  const brief = run.brief === null ? '' : firstSentence(run.brief);
  const endWords = showState ? stateWords(run, now) : openWords(run);
  return (
    <Link
      to="/radar/runs/$runId"
      params={{ runId: run.id }}
      search={filter === null ? {} : { project: filter }}
      className={classes['row']}
    >
      <span className={classes['line']}>
        <span className={classes['name']} {...(fresh ? { 'data-new': '' } : {})}>
          {name}
        </span>
        <span
          className={classes['dim']}
        >{`· ${scopeWords(run, projects)} · ${fromNow(run.startedAt, now)}`}</span>
        {fresh ? (
          <Badge size="xs" variant="light" color="gray" style={{ flex: 'none' }}>
            New
          </Badge>
        ) : null}
      </span>
      <span className={classes['line']}>
        <span className={classes['brief']}>
          {run.state === ResearchRunState.Failed ? (run.error ?? '') : brief}
        </span>
        <span className={classes['state']}>{endWords}</span>
      </span>
    </Link>
  );
}

/** A head over one raised list of runs. */
export function RunList({
  title,
  runs,
  projects,
  filter,
  seen,
  showState,
}: {
  readonly title: string;
  readonly runs: readonly ResearchRunDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
  readonly seen: ReadonlySet<string>;
  readonly showState: boolean;
}) {
  if (runs.length === 0) return null;
  return (
    <section aria-label={title}>
      <Group mb={8}>
        <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0}>
          {title}
        </Text>
      </Group>
      <RaisedPanel>
        {runs.map((run) => (
          <RunRow
            key={run.id}
            run={run}
            projects={projects}
            filter={filter}
            fresh={!showState && !seen.has(run.id)}
            showState={showState}
          />
        ))}
      </RaisedPanel>
    </section>
  );
}
