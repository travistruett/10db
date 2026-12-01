import type {
  ProjectId,
  ProjectViewDto,
  ResearchRunDto,
  ResearchRunId,
  ResearchTopicDto,
  ResearchTopicId,
} from '@10db/contracts';
import { ResearchRunState, TopicEvery, TopicState } from '@10db/contracts';
import { ActionIcon, Box, Text, Tooltip } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconClock, IconPlayerPause, IconPlus, IconTag } from '@tabler/icons-react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useRadarSearch, useTopicNames } from '../../daemon/radar-topic-queries';
import { RADAR_COLLAPSED_KEY, readCollapsed, writeCollapsed } from '../../shell/collapsed-projects';
import { CountBadge, CountTone } from '../../shell/count-badge';
import { CREATE_SLOT_CLASS } from '../../shell/create-button';
import { FolderGroup } from '../../shell/folder-group';
import { Panel } from '../../shell/panel';
import { PanelSearch } from '../../shell/panel-search';
import { fromNow, useNow } from '../../shell/relative';
import classes from './radar-panel.module.css';
import { runsNamed } from './run-names';
import { runLabel } from './run-label';
import { isReadyToRead } from './run-words';
import { useSeenReports } from './seen-reports';
import { topicName } from './topic-words';

/** A project's folder shows this many one-off checks before Show All. */
const ONE_OFFS_SHOWN = 5;

/** The folder for work that reads several projects or all of them; it is not a project's id. */
const ACROSS = 'across';

function RunRow({
  run,
  selected,
  fresh,
}: {
  readonly run: ResearchRunDto;
  readonly selected: boolean;
  readonly fresh: boolean;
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
      className={`${classes['row'] ?? ''} ${classes['nested'] ?? ''}`}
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

function TopicRow({
  topic,
  selected,
  unread,
}: {
  readonly topic: ResearchTopicDto;
  readonly selected: boolean;
  readonly unread: boolean;
}) {
  const paused = topic.state === TopicState.Paused;
  const Icon = topic.rhythm?.every === TopicEvery.OnRelease ? IconTag : IconClock;
  return (
    <Link
      to="/radar/topics/$topicId"
      params={{ topicId: topic.id }}
      className={`${classes['row'] ?? ''} ${classes['nested'] ?? ''}`}
      title={topicName(topic)}
      {...(selected ? { 'aria-current': 'page' as const } : {})}
    >
      <span className={classes['icon']} aria-hidden>
        <Icon size={14} stroke={1.5} />
      </span>
      <span className={classes['name']} style={paused ? { opacity: 0.6 } : undefined}>
        {topicName(topic)}
      </span>
      {unread ? <span className={classes['unread']} role="img" aria-label="New report" /> : null}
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

/** Whether work reads exactly one project, and which. */
function onlyProjectOf(
  projects: { readonly all: true } | { readonly ids: readonly ProjectId[] },
): ProjectId | null {
  if ('all' in projects) return null;
  const [only] = projects.ids;
  return projects.ids.length === 1 && only !== undefined ? only : null;
}

function runProject(run: ResearchRunDto): ProjectId | null {
  const [only] = run.projectIds;
  return !run.allProjects && run.projectIds.length === 1 && only !== undefined ? only : null;
}

/**
 * Radar's panel: Home, then a folder per project as Sessions has (Across projects first, when it has any), each
 * holding its topics and its one-off checks. The page follows the rail's project; the panel lists them all.
 */
export function RadarPanel({
  runs,
  topics,
  projects,
  railProject,
  selectedRunId,
  selectedTopicId,
  onPicked,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly topics: readonly ResearchTopicDto[];
  readonly projects: readonly ProjectViewDto[];
  /** Where a new topic starts. */
  readonly railProject: ProjectId | null;
  readonly selectedTopicId: ResearchTopicId | undefined;
  readonly selectedRunId: ResearchRunId | undefined;
  /** A row was chosen: a narrow window's sheet closes. */
  readonly onPicked: () => void;
}): ReactNode {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [collapsed, setCollapsed] = useState(() => readCollapsed(RADAR_COLLAPSED_KEY));
  useEffect(() => {
    writeCollapsed(RADAR_COLLAPSED_KEY, collapsed);
  }, [collapsed]);
  const seen = useSeenReports();
  const [searched] = useDebouncedValue(query.trim(), 250);
  const hits = useRadarSearch(searched);
  const q = query.trim().toLowerCase();
  const shownTopics = topics.filter((t) => q === '' || topicName(t).toLowerCase().includes(q));
  const oneOffs = runsNamed(
    runs.filter((run) => run.topicId === null),
    query,
  );
  const toRead = runs.filter(isReadyToRead).length;
  const matches = searched === '' ? [] : (hits.data?.hits ?? []);
  const unreadTopics = new Set(
    topics
      .filter((t) => {
        const newest = runs.find(
          (run) =>
            run.topicId === t.id &&
            (run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort),
        );
        return newest !== undefined && !seen.has(newest.id);
      })
      .map((t) => t.id),
  );

  const toggle = (key: string): void => {
    setCollapsed((now) => {
      const next = new Set(now);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const newTopic = (project: ProjectId | null): void => {
    onPicked();
    void navigate({
      to: '/radar/topics/new',
      search: project === null ? {} : { project },
    });
  };

  const folder = (
    key: string,
    label: string,
    folderTopics: readonly ResearchTopicDto[],
    folderRuns: readonly ResearchRunDto[],
    createIn: ProjectId | undefined,
  ): ReactNode => {
    // A search shows the folders that match; an empty folder has nothing to match.
    if (q !== '' && folderTopics.length === 0 && folderRuns.length === 0) return null;
    const open = !collapsed.has(key);
    const all = expanded.has(key);
    const shownRuns = all ? folderRuns : folderRuns.slice(0, ONE_OFFS_SHOWN);
    return (
      <div key={key} role="presentation">
        <FolderGroup
          label={label}
          open={open}
          onToggle={() => {
            toggle(key);
          }}
        />
        {open ? (
          <>
            {createIn === undefined || q !== '' ? null : (
              <button
                type="button"
                className={`${classes['row'] ?? ''} ${classes['nested'] ?? ''} ${classes['create'] ?? ''} ${CREATE_SLOT_CLASS}`}
                onClick={() => {
                  newTopic(createIn);
                }}
              >
                <span className={classes['icon']} aria-hidden>
                  <IconPlus size={14} stroke={1.5} />
                </span>
                <span className={classes['name']}>New Topic</span>
              </button>
            )}
            {folderTopics.map((topic) => (
              <TopicRow
                key={topic.id}
                topic={topic}
                selected={topic.id === selectedTopicId}
                unread={unreadTopics.has(topic.id)}
              />
            ))}
            {folderRuns.length === 0 ? null : (
              <>
                <div className={classes['label']}>One-off checks</div>
                {shownRuns.map((run) => (
                  <RunRow
                    key={run.id}
                    run={run}
                    selected={run.id === selectedRunId}
                    fresh={isReadyToRead(run) && !seen.has(run.id)}
                  />
                ))}
                {all || folderRuns.length <= ONE_OFFS_SHOWN ? null : (
                  <button
                    type="button"
                    className={`${classes['more'] ?? ''} ${classes['nested'] ?? ''}`}
                    onClick={() => {
                      setExpanded((now) => new Set([...now, key]));
                    }}
                  >
                    Show All
                  </button>
                )}
              </>
            )}
          </>
        ) : null}
      </div>
    );
  };

  // Work whose projects are all archived has no folder of its own, so it can still be paused or deleted.
  const known = new Set<ProjectId>(projects.map((p) => p.id));
  const archivedTopic = (t: ResearchTopicDto): boolean =>
    projects.length > 0 &&
    !('all' in t.projects) &&
    t.projects.ids.length > 0 &&
    t.projects.ids.every((id) => !known.has(id));
  const archivedRun = (run: ResearchRunDto): boolean =>
    projects.length > 0 &&
    !run.allProjects &&
    run.projectIds.length > 0 &&
    run.projectIds.every((id) => !known.has(id));
  const acrossTopics = shownTopics.filter(
    (t) => onlyProjectOf(t.projects) === null && !archivedTopic(t),
  );
  const acrossRuns = oneOffs.filter((run) => runProject(run) === null && !archivedRun(run));
  const archivedTopics = shownTopics.filter(archivedTopic);
  const archivedRuns = oneOffs.filter(archivedRun);
  const folders = projects.map((project) =>
    folder(
      project.id,
      project.name,
      shownTopics.filter((t) => onlyProjectOf(t.projects) === project.id),
      oneOffs.filter((run) => runProject(run) === project.id),
      project.id,
    ),
  );
  const nothing =
    q !== '' && shownTopics.length === 0 && oneOffs.length === 0 && matches.length === 0;
  return (
    <Panel
      section="radar"
      title="Radar"
      controls={
        <Tooltip label="New Topic" openDelay={500}>
          <ActionIcon
            variant="subtle"
            aria-label="New Topic"
            onClick={() => {
              newTopic(railProject);
            }}
          >
            <IconPlus size={16} stroke={1.5} />
          </ActionIcon>
        </Tooltip>
      }
    >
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
          activeOptions={{ exact: true }}
          className={classes['row']}
          {...(selectedRunId === undefined && selectedTopicId === undefined
            ? { 'aria-current': 'page' as const }
            : {})}
        >
          <span className={classes['name']}>Home</span>
          {toRead === 0 ? null : (
            <CountBadge
              count={toRead}
              tone={CountTone.Attention}
              phrase={`${String(toRead)} to read`}
            />
          )}
        </Link>
        {acrossTopics.length === 0 && acrossRuns.length === 0
          ? null
          : folder(ACROSS, 'Across projects', acrossTopics, acrossRuns, undefined)}
        {folders}
        {archivedTopics.length === 0 && archivedRuns.length === 0
          ? null
          : folder('archived', 'Archived projects', archivedTopics, archivedRuns, undefined)}
        {matches.length === 0 ? null : (
          <>
            <div className={classes['group']}>In reports</div>
            {matches.map((hit, index) => (
              <Link
                key={`${hit.runId}-${hit.findingId ?? hit.kind}-${String(index)}`}
                to="/radar/runs/$runId"
                params={{ runId: hit.runId }}
                {...(hit.findingId === null ? {} : { hash: `finding-${hit.findingId}` })}
                className={classes['row']}
                title={hit.text}
              >
                <span className={classes['name']}>{hit.text}</span>
              </Link>
            ))}
          </>
        )}
        {nothing ? (
          <Text size="xs" c="dimmed" px="xs" py="xs">
            No report matches.
          </Text>
        ) : null}
      </Box>
    </Panel>
  );
}
