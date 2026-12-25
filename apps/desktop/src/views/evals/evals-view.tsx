import {
  EvalAssessmentState,
  NewEvalOrigin,
  type EvalCallSiteCountDto,
  type EvalDriftDto,
  type EvalsDto,
  type ProjectViewDto,
} from '@10db/contracts';
import { Button, Code, Container, Group, Menu, Paper, Stack, Text, Tooltip } from '@mantine/core';
import { IconFlask, IconPlus, IconRefresh, IconSparkles } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useEvalSuggestStatus } from '../../daemon/eval-suggest-queries';
import { useEvals } from '../../daemon/evals-queries';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { absoluteTime, fromNow, useNow } from '../../shell/relative';
import { PageIntro, PageTabs, type PageTab } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { HINTED_MENU_WIDTH, MenuItemText } from '../../shell/menu-item-text';
import { SplitButton } from '../../shell/split-button';
import { TitleRow } from '../../shell/title-row';
import { useSelectedProject } from '../../shell/selected-project';
import { AssessAction, useEvalAssessment, type EvalAssessment } from './assess-action';
import { ByModel } from './by-model';
import { EvalFilter, EvalsTable, evalRows, rowMatches, suiteFilter } from './evals-table';
import { EvalsSkeleton } from './evals-skeleton';
import { EvalsSummary } from './evals-summary';
import { prefillFromProposal } from './new-eval-draft';
import { NewEvalModal, type NewEvalPrefill } from './new-eval-modal';
import { SuggestedEvalsModal } from './suggested-evals-modal';
import { SuiteDrawer } from './suite-drawer';
import { ControlSize } from '../../shell/control-size';

const EvalsPage = { Evals: 'evals', Models: 'models' } as const;
type EvalsPage = (typeof EvalsPage)[keyof typeof EvalsPage];
const EVALS_TABS: readonly PageTab<EvalsPage>[] = [
  { value: EvalsPage.Evals, label: 'Evals' },
  { value: EvalsPage.Models, label: 'Models' },
];

/** How many unlinked eval files show before the rest fold away. */
const UNLINKED_SHOWN = 6;

/** When the evals were last assessed, in words, with the exact time and commit in a tooltip. */
function AssessedWhen({
  evals,
  assessedAt,
}: {
  readonly evals: EvalsDto;
  readonly assessedAt: NonNullable<EvalsDto['assessedAt']>;
}) {
  const now = useNow();
  const assessing = evals.assessment.state === EvalAssessmentState.Assessing;
  const commit = evals.commit === null ? null : evals.commit.slice(0, 7);
  return (
    <Tooltip label={`${absoluteTime(assessedAt)}${commit === null ? '' : ` · read at ${commit}`}`}>
      <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
        {assessing ? 'Assessing…' : `Assessed ${fromNow(assessedAt, now)}`}
      </Text>
    </Tooltip>
  );
}

/** One bordered line on the Evals page: a sentence and what to do about it. */
function Notice({
  lead,
  children,
  action,
  below,
}: {
  readonly lead: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
  readonly below?: ReactNode;
}) {
  return (
    <Paper withBorder radius="md" px="md" py="sm" bg="var(--mantine-color-body)">
      <Stack gap={8}>
        <Group justify="space-between" wrap="nowrap" gap="md" align="center">
          <Text size="sm">
            <Text span fw={600} c="var(--mantine-color-bright)">
              {lead}
            </Text>
            {children === undefined ? null : <> {children}</>}
          </Text>
          {action === undefined ? null : <div style={{ flexShrink: 0 }}>{action}</div>}
        </Group>
        {below}
      </Stack>
    </Paper>
  );
}

/** What the assessment is doing or has just said, above the suites. */
function AssessmentNotice({
  evals,
  assessment,
  project,
}: {
  readonly evals: EvalsDto;
  readonly assessment: EvalAssessment;
  readonly project: ProjectViewDto;
}) {
  const action = <AssessAction assessment={assessment} project={project} />;
  if (assessment.busy)
    return (
      <Notice lead="Assessing your evals…">
        Reading the eval files and the code that calls a model. This takes a minute or two.
      </Notice>
    );
  if (assessment.unavailable)
    return (
      <Notice lead="10db can't assess these on its own." action={action}>
        {evals.assessment.reason ?? 'It has no model to ask for this project.'}
      </Notice>
    );
  if (assessment.failure !== null)
    return (
      <Notice lead="The last assessment failed." action={action}>
        {assessment.failure}
      </Notice>
    );
  if (evals.assessedAt === null)
    return (
      <Notice lead="Not assessed yet." action={action}>
        Assessing adds each suite's bar, the code it covers and the LLM work with no eval.
      </Notice>
    );
  return null;
}

/** A count and its noun, singular for one. */
const counted = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** What changed since the last assessment that it misses, and the button that brings it up to date. */
function SinceAssessment({
  drift,
  assessment,
  project,
}: {
  readonly drift: EvalDriftDto;
  readonly assessment: EvalAssessment;
  readonly project: ProjectViewDto;
}) {
  const parts = [
    ...(drift.newEvalFiles.length > 0
      ? [counted(drift.newEvalFiles.length, 'new eval file', 'new eval files')]
      : []),
    ...(drift.newGaps.length > 0
      ? [counted(drift.newGaps.length, 'new LLM call with no eval', 'new LLM calls with no eval')]
      : []),
    ...(drift.missingPaths.length > 0
      ? [counted(drift.missingPaths.length, 'path it names is gone', 'paths it names are gone')]
      : []),
  ];
  return (
    <Notice
      lead="Changed since the last assessment:"
      action={<AssessAction assessment={assessment} project={project} />}
      below={
        <PathList
          paths={[
            ...drift.newEvalFiles,
            ...drift.newGaps.map((g) => g.where),
            ...drift.missingPaths,
          ]}
        />
      }
    >
      {`${parts.join(' · ')}.`}
    </Notice>
  );
}

/** Paths as code, folded past six. */
function PathList({ paths }: { readonly paths: readonly string[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? paths : paths.slice(0, UNLINKED_SHOWN);
  return (
    <Group gap={6}>
      {shown.map((path) => (
        <Code key={path}>{path}</Code>
      ))}
      {paths.length > UNLINKED_SHOWN ? (
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? 'Show Fewer' : `${String(paths.length - UNLINKED_SHOWN)} More`}
        </Button>
      ) : null}
    </Group>
  );
}

/** What each call pattern found at HEAD, so a pattern that is too broad shows. */
function callSitesText(counts: readonly EvalCallSiteCountDto[]): string {
  return counts
    .map(
      (c) =>
        `${c.label} ${c.count === null ? 'refused by git' : `${String(c.count)}${c.capped ? '+' : ''}`}`,
    )
    .join(' · ');
}

/** A project with no eval file and no result: write one, or have 10db look for the ones it already has. */
function NoEvals({
  evals,
  assessment,
  project,
  onNewEval,
  onSuggest,
}: {
  readonly evals: EvalsDto;
  readonly assessment: EvalAssessment;
  readonly project: ProjectViewDto;
  readonly onNewEval: () => void;
  /** Null where the project has no model to ask. */
  readonly onSuggest: (() => void) | null;
}) {
  if (assessment.busy)
    return (
      <EmptyState icon={IconFlask} title="Assessing your evals…">
        Looking for evals this project already has.
      </EmptyState>
    );
  const said = assessment.failure ?? (assessment.unavailable ? evals.assessment.reason : null);
  return (
    <EmptyState
      icon={IconFlask}
      title="No evals yet"
      action={{ label: 'New Eval', icon: IconPlus, emphasis: 'filled', onClick: onNewEval }}
      extra={
        <Group gap="xs">
          {onSuggest === null ? null : (
            <Button
              size="sm"
              variant="default"
              leftSection={<IconSparkles size={14} stroke={1.5} />}
              onClick={onSuggest}
            >
              Suggest Evals
            </Button>
          )}
          <AssessAction assessment={assessment} project={project} size="sm" />
        </Group>
      }
    >
      {said ??
        'An eval checks what a model in your project answers, so a change can’t quietly make it worse. Write one, or Assess to find the ones this project already has.'}
    </EmptyState>
  );
}

function ProjectEvals({ project }: { readonly project: ProjectViewDto }) {
  const evals = useEvals(project.id);
  const assessment = useEvalAssessment(
    evals.data?.assessment ?? { state: EvalAssessmentState.Idle, reason: null },
    project.id,
  );
  const [page, setPage] = useState<EvalsPage>(EvalsPage.Evals);
  const [filter, setFilter] = useState<EvalFilter | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [newEval, setNewEval] = useState<NewEvalPrefill | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  /** The names of the suggestions filed as tasks since the page opened. */
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set());
  const canSuggest = useEvalSuggestStatus(project.id).data;
  const suggest = (): void => {
    setNewEval(null);
    setSuggesting(true);
  };
  const header = (
    <>
      <TitleRow title="Evals" meta={<ScopeBadge name={project.name} projectId={project.id} />} />
      <PageIntro
        tabs={<PageTabs label="Evals view" tabs={EVALS_TABS} value={page} onChange={setPage} />}
        actions={
          <SplitButton
            size={ControlSize.Toolbar}
            leftSection={<IconPlus size={14} stroke={1.5} />}
            onClick={() => {
              setNewEval({ origin: NewEvalOrigin.Page });
            }}
            menuLabel="More Ways to Add an Eval"
            menuWidth={HINTED_MENU_WIDTH}
            menu={
              <>
                <Menu.Item
                  leftSection={<IconSparkles size={16} stroke={1.5} />}
                  disabled={canSuggest?.available !== true}
                  onClick={suggest}
                >
                  <MenuItemText
                    label="Suggest Evals"
                    hint={
                      canSuggest?.reason ??
                      'From model calls with no eval, past fixes and open bugs'
                    }
                  />
                </Menu.Item>
                <Menu.Item
                  leftSection={<IconRefresh size={16} stroke={1.5} />}
                  disabled={assessment.busy || assessment.unavailable}
                  onClick={assessment.run}
                >
                  <MenuItemText
                    label="Assess Again"
                    hint="Reads your eval files and model calls afresh"
                  />
                </Menu.Item>
              </>
            }
          >
            New Eval
          </SplitButton>
        }
      />
    </>
  );
  const newEvalModal = (
    <NewEvalModal
      projectId={project.id}
      prefill={newEval}
      onClose={() => {
        setNewEval(null);
      }}
      {...(canSuggest?.available === true ? { onSuggest: suggest } : {})}
      onFiled={(prefill) => {
        const name = prefill.behavior;
        if (prefill.origin === NewEvalOrigin.Suggestion && name !== undefined)
          setUsed((now) => new Set([...now, name]));
      }}
    />
  );
  if (evals.data === undefined)
    return (
      <>
        {header}
        {evals.isError ? (
          <Text size="sm" c="red">
            {evals.error.message}
          </Text>
        ) : (
          <EvalsSkeleton />
        )}
        {newEvalModal}
      </>
    );
  const data = evals.data;
  const rows = evalRows(data.suites, data.gaps, data.unlinked);
  const notAssessed = data.gaps === null;
  const nothing = rows.length === 0;
  return (
    <>
      {header}
      {page === EvalsPage.Models ? (
        <ByModel projectId={project.id} />
      ) : (
        <Stack gap="md">
          {nothing ? null : (
            <>
              <EvalsSummary
                standing={{
                  suites: data.suites,
                  gaps: data.gaps?.length ?? null,
                  files: data.unlinked.length,
                }}
                filter={filter}
                onFilter={setFilter}
                // Before the first assessment the notice below says so.
                aside={
                  data.assessedAt === null ? null : (
                    <AssessedWhen evals={data} assessedAt={data.assessedAt} />
                  )
                }
              />
              <AssessmentNotice evals={data} assessment={assessment} project={project} />
            </>
          )}
          {data.drift === null ? null : (
            <SinceAssessment drift={data.drift} assessment={assessment} project={project} />
          )}
          {nothing ? (
            <NoEvals
              evals={data}
              assessment={assessment}
              project={project}
              onNewEval={() => {
                setNewEval({ origin: NewEvalOrigin.Page });
              }}
              onSuggest={canSuggest?.available === true ? suggest : null}
            />
          ) : (
            <Stack gap={6}>
              {filter === EvalFilter.NoEval && notAssessed ? (
                <Text size="xs" c="dimmed">
                  Not assessed yet. Assess finds the LLM work with no eval.
                </Text>
              ) : null}
              {filter === EvalFilter.NoEval && data.callSites.length > 0 ? (
                <Text size="xs" c="dimmed">
                  {`Sites found at HEAD by call pattern: ${callSitesText(data.callSites)}`}
                </Text>
              ) : null}
              <EvalsTable
                rows={rows.filter((row) => rowMatches(row, filter))}
                filter={filter}
                openKey={open}
                notAssessed={notAssessed}
                onOpen={(suite) => {
                  setOpen(suite.key);
                }}
                onNewEval={setNewEval}
              />
            </Stack>
          )}
        </Stack>
      )}
      {newEvalModal}
      <SuggestedEvalsModal
        projectId={project.id}
        opened={suggesting}
        used={used}
        notRun={data.suites.filter((s) => suiteFilter(s) === EvalFilter.NotRun).length}
        onClose={() => {
          setSuggesting(false);
        }}
        onUse={(proposal) => {
          setSuggesting(false);
          setNewEval(prefillFromProposal(proposal));
        }}
        onShowNotRun={() => {
          setSuggesting(false);
          setPage(EvalsPage.Evals);
          setFilter(EvalFilter.NotRun);
        }}
      />
      <SuiteDrawer
        projectId={project.id}
        suiteKey={open}
        onClose={() => {
          setOpen(null);
        }}
      />
    </>
  );
}

/**
 * A project's evals: each suite found in its repository at HEAD, its last result per model, trend and
 * cost, and the LLM work no eval covers. It reads eval files at HEAD and result files in the checkout, and never runs an eval.
 */
export function EvalsView() {
  const { project } = useSelectedProject();
  return (
    <Container size={ContentWidth.Page} w="100%">
      <Stack>
        {project ? <ProjectEvals key={project.id} project={project} /> : <TitleRow title="Evals" />}
      </Stack>
    </Container>
  );
}
