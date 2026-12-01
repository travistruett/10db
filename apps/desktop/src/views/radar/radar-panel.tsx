import type {
  ProjectId,
  ProjectViewDto,
  ResearchRunDto,
  ResearchRunId,
  ResearchTopicDto,
  ResearchTopicId,
} from '@10db/contracts';
import { ResearchRunState, TopicState } from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconPlayerPause } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useRadarSearch, useTopicNames } from '../../daemon/radar-topic-queries';
import { Panel } from '../../shell/panel';
import { PanelSearch } from '../../shell/panel-search';
import { fromNow, useNow } from '../../shell/relative';
import classes from './radar-panel.module.css';
import { groupRuns, runsFor, runsNamed } from './run-groups';
import { runLabel } from './run-label';
import { useSeenReports } from './seen-reports';
import { topicName, topicsFor } from './topic-words';

/** One-off checks show this many before Show All. */
const ONE_OFFS_SHOWN = 10;

function RunRow({
  run,
  selected,
  fresh,
  filter,
}: {
  readonly run: ResearchRunDto;
  readonly selected: boolean;
  readonly fresh: boolean;
  readonly filter: ProjectId | null;
}) {
  const now = useNow();
  const mark =
    run.state === ResearchRunState.Running || run.state === ResearchRunState.Queued
      ? 'running'
      : run.state === ResearchRunState.Failed
        ? 'failed'
        : null;
  const name = runLabel(run, useTopicNames());
  return (
    <Link
      to="/radar/runs/$runId"
      params={{ runId: run.id }}
      search={filter === null ? {} : { project: filter }}
      className={classes['row']}
      {...(selected ? { 'aria-current': 'page' as const } : {})}
      title={name}
    >
      {mark === null ? null : <span className={classes['mark']} data-state={mark} aria-hidden />}
      <span className={classes['name']} {...(fresh ? { 'data-new': '' } : {})}>
        {name}
      </span>
      <span className={classes['age']}>{fromNow(run.startedAt, now).replace(' ago', '')}</span>
    </Link>
  );
}

interface TopicGroup {
  readonly name: string;
  readonly topics: readonly ResearchTopicDto[];
}

/**
 * Topics under Across projects (every project, or several) and then under the one project each reads, in the
 * order the projects are listed.
 */
function topicGroups(
  topics: readonly ResearchTopicDto[],
  projects: readonly ProjectViewDto[],
): readonly TopicGroup[] {
  const everywhere = topics.filter((t) => 'all' in t.projects || t.projects.ids.length !== 1);
  const groups: TopicGroup[] =
    everywhere.length === 0 ? [] : [{ name: 'Across projects', topics: everywhere }];
  for (const project of projects) {
    const own = topics.filter(
      (t) =>
        !('all' in t.projects) && t.projects.ids.length === 1 && t.projects.ids[0] === project.id,
    );
    if (own.length > 0) groups.push({ name: project.name, topics: own });
  }
  return groups;
}

function TopicRow({
  topic,
  selected,
}: {
  readonly topic: ResearchTopicDto;
  readonly selected: boolean;
}) {
  const paused = topic.state === TopicState.Paused;
  return (
    <Link
      to="/radar/topics/$topicId"
      params={{ topicId: topic.id }}
      className={classes['row']}
      title={topicName(topic)}
      {...(selected ? { 'aria-current': 'page' as const } : {})}
    >
      <span className={classes['name']} style={paused ? { opacity: 0.6 } : undefined}>
        {topicName(topic)}
      </span>
      {paused ? (
        <IconPlayerPause
          size={12}
          stroke={1.5}
          color="var(--mantine-color-dimmed)"
          aria-label="Paused"
        />
      ) : topic.state === TopicState.Draft ? (
        <span className={classes['age']}>Draft</span>
      ) : null}
    </Link>
  );
}

/**
 * Radar's panel: All, then the reports with something open to read, then the other runs newest first.
 * It follows the page's project filter and has a search by name.
 */
export function RadarPanel({
  runs,
  topics,
  projects,
  filter,
  selectedRunId,
  selectedTopicId,
  onPicked,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly topics: readonly ResearchTopicDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly selectedTopicId: ResearchTopicId | undefined;
  readonly filter: ProjectId | null;
  readonly selectedRunId: ResearchRunId | undefined;
  /** A row or All was chosen: a narrow window's sheet closes. */
  readonly onPicked: () => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const seen = useSeenReports();
  const { ready, rest } = groupRuns(runsNamed(runsFor(runs, filter), query));
  const [searched] = useDebouncedValue(query.trim(), 250);
  const hits = useRadarSearch(searched);
  const groups = topicGroups(
    topicsFor(topics, filter).filter(
      (topic) =>
        query.trim() === '' || topicName(topic).toLowerCase().includes(query.trim().toLowerCase()),
    ),
    projects,
  );
  const matches = searched === '' ? [] : (hits.data?.hits ?? []);
  const shown = all ? rest : rest.slice(0, ONE_OFFS_SHOWN);
  return (
    <Panel section="radar" title="Radar">
      <Box
        component="nav"
        aria-label="Radar panel"
        onClickCapture={(event) => {
          if (event.target instanceof Element && event.target.closest('a') !== null) onPicked();
        }}
      >
        <Box pt={4} pb={8}>
          <PanelSearch
            aria-label="Search Radar"
            placeholder="Search Radar"
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
            }}
          />
        </Box>
        <Link
          to="/radar"
          search={filter === null ? {} : { project: filter }}
          className={classes['row']}
          {...(selectedRunId === undefined && selectedTopicId === undefined
            ? { 'aria-current': 'page' as const }
            : {})}
        >
          <span className={classes['name']}>All</span>
        </Link>
        {ready.length === 0 ? null : (
          <>
            <div className={classes['group']}>Ready to Read</div>
            {ready.map((run) => (
              <RunRow
                key={run.id}
                run={run}
                selected={run.id === selectedRunId}
                fresh={!seen.has(run.id)}
                filter={filter}
              />
            ))}
          </>
        )}
        {rest.length === 0 ? null : (
          <>
            <div className={classes['group']}>One-off checks</div>
            {shown.map((run) => (
              <RunRow
                key={run.id}
                run={run}
                selected={run.id === selectedRunId}
                fresh={false}
                filter={filter}
              />
            ))}
            {all || rest.length <= ONE_OFFS_SHOWN ? null : (
              <button
                type="button"
                className={classes['more']}
                onClick={() => {
                  setAll(true);
                }}
              >
                Show All
              </button>
            )}
          </>
        )}
        {groups.map((group) => (
          <div key={group.name}>
            <div className={classes['group']}>{group.name}</div>
            {group.topics.map((topic) => (
              <TopicRow key={topic.id} topic={topic} selected={topic.id === selectedTopicId} />
            ))}
          </div>
        ))}
        {matches.length === 0 ? null : (
          <>
            <div className={classes['group']}>In reports</div>
            {matches.map((hit, index) => (
              <Link
                key={`${hit.runId}-${hit.findingId ?? hit.kind}-${String(index)}`}
                to="/radar/runs/$runId"
                params={{ runId: hit.runId }}
                {...(hit.findingId === null ? {} : { hash: `finding-${hit.findingId}` })}
                search={filter === null ? {} : { project: filter }}
                className={classes['row']}
                title={hit.text}
              >
                <span className={classes['name']}>{hit.text}</span>
              </Link>
            ))}
          </>
        )}
        {ready.length === 0 &&
        rest.length === 0 &&
        groups.length === 0 &&
        matches.length === 0 &&
        (query.trim() !== '' || filter !== null) ? (
          <Text size="xs" c="dimmed" px="xs" py="xs">
            {query.trim() !== '' ? 'No report matches.' : 'Nothing for this project yet.'}
          </Text>
        ) : null}
      </Box>
    </Panel>
  );
}
