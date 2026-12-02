import type {
  ProjectId,
  ProjectViewDto,
  ResearchRunDto,
  ResearchRunId,
  ResearchTopicDto,
  ResearchTopicId,
} from '@10db/contracts';
import { ResearchRunState, TopicEvery, TopicState } from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconClock,
  IconHome,
  IconPlayerPause,
  IconSearch,
  IconTag,
} from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useRadarSearch, useTopicNames } from '../../daemon/radar-topic-queries';
import { RADAR_COLLAPSED_KEY, readCollapsed, writeCollapsed } from '../../shell/collapsed-projects';
import { CountBadge, CountTone } from '../../shell/count-badge';
import { FolderGroup } from '../../shell/folder-group';
import { Panel } from '../../shell/panel';
import { PanelActions, PanelCreate } from '../../shell/panel-actions';
import { PanelSearch } from '../../shell/panel-search';
import { useNow } from '../../shell/relative';
import classes from './radar-panel.module.css';
import { runsNamed } from './run-names';
import { runLabel } from './run-label';
import { isReadyToRead, shortDate } from './run-words';
import { useSeenReports } from './seen-reports';
import { NewTopicModal } from './new-topic-modal';
import { RunRowMenu, TopicRowMenu } from './radar-row-menu';
import { topicName } from './topic-words';

/** "now", "8m", "3h", "2d" or "Dec 1": a row's age, short enough to leave its name the room. */
function shortAge(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${String(minutes)}m`;
  if (minutes < 24 * 60) return `${String(Math.floor(minutes / 60))}h`;
  if (minutes < 7 * 24 * 60) return `${String(Math.floor(minutes / (24 * 60)))}d`;
  return shortDate(at);
}

/** A project's folder shows this many one-off checks before Show All. */
const ONE_OFFS_SHOWN = 5;

/** The folder for work that reads several projects or all of them; it is not a project's id. */
const ACROSS = 'across';

function RunRow({
  run,
  selected,
  fresh,
  onPicked,
}: {
  readonly run: ResearchRunDto;
  readonly selected: boolean;
  readonly fresh: boolean;
  readonly onPicked: () => void;
}) {
  const now = useNow();
  const mark =
    run.state === ResearchRunState.Running || run.state === ResearchRunState.Queued
      ? 'running'
      : run.state === ResearchRunState.Failed
        ? 'failed'
        : null;
  const name = runLabel(run, useTopicNames());
  const Icon = mark === 'failed' ? IconAlertTriangle : IconSearch;
  return (
    <div className={classes['item']}>
      <Link
        to="/radar/runs/$runId"
        params={{ runId: run.id }}
        className={`${classes['row'] ?? ''} ${classes['nested'] ?? ''}`}
        {...(selected ? { 'aria-current': 'page' as const } : {})}
        title={name}
      >
        {mark === 'running' ? (
          <span className={classes['icon']} aria-hidden>
            <span className={classes['mark']} data-state={mark} />
          </span>
        ) : (
          <span
            className={classes['icon']}
            {...(mark === 'failed' ? { 'data-failed': '' } : {})}
            aria-hidden
          >
            <Icon size={14} stroke={1.5} />
          </span>
        )}
        <span className={classes['name']} {...(fresh ? { 'data-new': '' } : {})}>
          {name}
        </span>
        <span className={classes['end']}>
          <span className={classes['age']}>{shortAge(run.startedAt, now)}</span>
        </span>
      </Link>
      <RunRowMenu run={run} onPicked={onPicked} />
    </div>
  );
}

function TopicRow({
  topic,
  selected,
  unread,
  onPicked,
}: {
  readonly topic: ResearchTopicDto;
  readonly selected: boolean;
  readonly unread: boolean;
  readonly onPicked: () => void;
}) {
  const paused = topic.state === TopicState.Paused;
  const Icon = topic.rhythm?.every === TopicEvery.OnRelease ? IconTag : IconClock;
  return (
    <div className={classes['item']}>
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
        <span className={classes['end']}>
          {unread ? (
            <span className={classes['unread']} role="img" aria-label="New report" />
          ) : null}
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
        </span>
      </Link>
      <TopicRowMenu topic={topic} selected={selected} onPicked={onPicked} />
    </div>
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
 * Radar's panel: the bar's New Topic, search and Home, then a folder per project that has work, as Sessions has
 * (Across projects first, when it has any), each holding its topics (a clock or a tag) and then its one-off
 * checks (a magnifier). The page follows the rail's project; the panel lists them all.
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
  const [creating, setCreating] = useState(false);

  const folder = (
    key: string,
    label: string,
    folderTopics: readonly ResearchTopicDto[],
    folderRuns: readonly ResearchRunDto[],
  ): ReactNode => {
    // A project with no topics and no checks has no folder: New Topic in the bar makes one.
    if (folderTopics.length === 0 && folderRuns.length === 0) return null;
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
            {folderTopics.map((topic) => (
              <TopicRow
                key={topic.id}
                topic={topic}
                selected={topic.id === selectedTopicId}
                unread={unreadTopics.has(topic.id)}
                onPicked={onPicked}
              />
            ))}
            {folderRuns.length === 0 ? null : (
              <>
                {shownRuns.map((run) => (
                  <RunRow
                    key={run.id}
                    run={run}
                    selected={run.id === selectedRunId}
                    fresh={isReadyToRead(run) && !seen.has(run.id)}
                    onPicked={onPicked}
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
    ),
  );
  const nothing =
    q !== '' && shownTopics.length === 0 && oneOffs.length === 0 && matches.length === 0;
  return (
    <Panel section="radar" title="Radar">
      <Box
        component="nav"
        aria-label="Radar panel"
        onClickCapture={(event) => {
          if (event.target instanceof Element && event.target.closest('a') !== null) onPicked();
        }}
      >
        <PanelActions
          create={
            <PanelCreate
              hint="A topic Radar checks on a rhythm"
              onClick={() => {
                setCreating(true);
              }}
            >
              New Topic
            </PanelCreate>
          }
        />
        <NewTopicModal
          opened={creating}
          onClose={() => {
            setCreating(false);
          }}
          project={railProject}
          onStarted={onPicked}
        />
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
          className={`${classes['row'] ?? ''} ${classes['home'] ?? ''}`}
          {...(selectedRunId === undefined && selectedTopicId === undefined
            ? { 'aria-current': 'page' as const }
            : {})}
        >
          <span className={classes['icon']} aria-hidden>
            <IconHome size={14} stroke={1.5} />
          </span>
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
          : folder(ACROSS, 'Across projects', acrossTopics, acrossRuns)}
        {folders}
        {archivedTopics.length === 0 && archivedRuns.length === 0
          ? null
          : folder('archived', 'Archived projects', archivedTopics, archivedRuns)}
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
