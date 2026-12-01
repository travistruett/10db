import type { ProjectId, ProjectViewDto, ResearchRunDto } from '@10db/contracts';
import { Alert, Button, Container, Stack, Text } from '@mantine/core';
import { IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { GuideLink, PageIntro } from '../../shell/page-intro';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { ProjectFilter } from '../../shell/project-filter';
import { TitleRow } from '../../shell/title-row';
import { startingChecked, type CheckedAgainst } from './check-against';
import { RADAR_GUIDE, RadarGuide } from './radar-guide';
import { ResearchBox } from './research-box';
import { groupRuns, runsFor } from './run-groups';
import { RunList } from './run-list';
import { useSeenReports } from './seen-reports';

/** One-off checks on the home page: the last few runs that are not waiting to be read. */
const ONE_OFFS_ON_HOME = 5;

/** The example the empty page offers, naming the project checked. */
function exampleFor(name: string): string {
  return `Is there anything in the latest Claude Code release that ${name} should start using?`;
}

/** Radar's home: the Research It box, the reports to read and the other runs. */
export function RadarHome({
  runs,
  projects,
  filter,
  onFilter,
  railProject,
}: {
  readonly runs: {
    readonly data: readonly ResearchRunDto[] | undefined;
    readonly isPending: boolean;
    readonly error: Error | null;
  };
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
  readonly onFilter: (project: ProjectId | null) => void;
  /** The rail's project, where Check against starts. */
  readonly railProject: ProjectId | null;
}) {
  const navigate = useNavigate();
  const guide = usePageGuide(RADAR_GUIDE);
  const seen = useSeenReports();
  const [text, setText] = useState('');
  // Until the builder picks, Check against follows the page's project, or the rail's.
  const [picked, setChecked] = useState<CheckedAgainst | null>(null);
  const checked = picked ?? startingChecked(filter ?? railProject);
  const [showAll, setShowAll] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  // The page opens with the cursor in the box.
  useEffect(() => {
    field.current?.focus();
  }, []);
  const all = runs.data ?? [];
  const shown = runsFor(all, filter);
  const { ready, rest } = groupRuns(shown);
  const oneOffs = showAll ? rest : rest.slice(0, ONE_OFFS_ON_HOME);
  const firstTime = runs.data !== undefined && all.length === 0;
  const checkedName =
    projects.find((p) => checked.includes(p.id))?.name ??
    (checked.length === 0 ? 'your project' : 'your projects');
  const fillExample = (): void => {
    setText(exampleFor(checkedName));
    field.current?.focus();
  };
  const filterName = projects.find((p) => p.id === filter)?.name;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title="Radar" />
      <Stack gap="lg">
        <PageIntro
          description="Research, checked against your projects."
          {...(firstTime
            ? {}
            : { guide: <GuideLink onOpen={guide.opener.onOpen}>{RADAR_GUIDE}</GuideLink> })}
          actions={<ProjectFilter projects={projects} value={filter} onChange={onFilter} />}
        />
        <ResearchBox
          projects={projects}
          text={text}
          onText={setText}
          checked={checked}
          onChecked={setChecked}
          fieldRef={field}
          onStarted={(run) => {
            void navigate({
              to: '/radar/runs/$runId',
              params: { runId: run.id },
              search: filter === null ? {} : { project: filter },
            });
          }}
        />
        {runs.error !== null ? (
          <Alert color="red" title="Couldn't load Radar">
            {runs.error.message}
          </Alert>
        ) : runs.isPending ? (
          <PageLoading shape={PageLoadingShape.List} rows={3} label="Loading Radar" />
        ) : firstTime ? (
          <EmptyState
            icon={IconRadar2}
            title="Nothing to read yet"
            action={{ label: 'Try an Example', onClick: fillExample }}
            extra={
              <Button variant="default" onClick={guide.opener.onOpen}>
                How Radar Works
              </Button>
            }
          >
            Paste something you read today. Radar checks it against your project&apos;s files and
            decisions.
          </EmptyState>
        ) : shown.length === 0 ? (
          <Text size="sm" c="dimmed">
            {`Nothing for ${filterName ?? 'this project'} yet.`}
          </Text>
        ) : (
          <>
            <RunList
              title="Ready to Read"
              runs={ready}
              projects={projects}
              filter={filter}
              seen={seen}
              showState={false}
            />
            <Stack gap="xs">
              <RunList
                title="One-off checks"
                runs={oneOffs}
                projects={projects}
                filter={filter}
                seen={seen}
                showState
              />
              {showAll || rest.length <= ONE_OFFS_ON_HOME ? null : (
                <Button
                  variant="subtle"
                  size="compact-sm"
                  style={{ alignSelf: 'flex-start' }}
                  onClick={() => {
                    setShowAll(true);
                  }}
                >
                  Show All
                </Button>
              )}
            </Stack>
          </>
        )}
      </Stack>
      <RadarGuide guide={guide} {...(firstTime ? { onTry: fillExample } : {})} />
    </Container>
  );
}
