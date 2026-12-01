import type { ProjectId, ResearchRunDto, ResearchRunId } from '@10db/contracts';
import { ResearchRunState } from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { Panel } from '../../shell/panel';
import { PanelSearch } from '../../shell/panel-search';
import { fromNow, useNow } from '../../shell/relative';
import classes from './radar-panel.module.css';
import { groupRuns, runsFor, runsNamed } from './run-groups';
import { runName } from './run-words';
import { useSeenReports } from './seen-reports';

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
  const name = runName(run.input);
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

/**
 * Radar's panel: All, then the reports with something open to read, then the other runs newest first.
 * It follows the page's project filter and has a search by name.
 */
export function RadarPanel({
  runs,
  filter,
  selectedRunId,
  onPicked,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly filter: ProjectId | null;
  readonly selectedRunId: ResearchRunId | undefined;
  /** A row or All was chosen: a narrow window's sheet closes. */
  readonly onPicked: () => void;
}): ReactNode {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const seen = useSeenReports();
  const { ready, rest } = groupRuns(runsNamed(runsFor(runs, filter), query));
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
          {...(selectedRunId === undefined ? { 'aria-current': 'page' as const } : {})}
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
        {ready.length === 0 && rest.length === 0 && (query.trim() !== '' || filter !== null) ? (
          <Text size="xs" c="dimmed" px="xs" py="xs">
            {query.trim() !== '' ? 'No report matches.' : 'Nothing for this project yet.'}
          </Text>
        ) : null}
      </Box>
    </Panel>
  );
}
