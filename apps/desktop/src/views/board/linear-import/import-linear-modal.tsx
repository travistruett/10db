import {
  DEFAULT_BOARD_COLUMN,
  LINEAR_IMPORT_MAX,
  LinearSkipReason,
  type LinearImportResult,
  type LinearImportUndoResult,
  type LinearIssueRow,
  type ProjectViewDto,
  type TaskId,
} from '@10db/contracts';
import {
  Anchor,
  Box,
  Button,
  Group,
  Modal,
  Select,
  Skeleton,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useRef, useState } from 'react';
import { DaemonRequestError } from '../../../daemon/client';
import {
  useImportLinearIssues,
  useLinearIssues,
  useUndoLinearImport,
} from '../../../daemon/linear-import-queries';
import { useImportFromLinear } from '../../../daemon/sign-in-queries';
import { useBoardColumns } from '../../../daemon/queries';
import { ImportFrame } from './import-frame';
import { useOpenSession } from '../../sessions/open-session';
import { SettingsSectionKey } from '../../settings/sections';
import { IssueList } from './issue-list';
import {
  EMPTY_FILTERS,
  HIDE_LABEL,
  STATUS_ALL,
  STATUS_TODO,
  choicesOf,
  filterIssues,
  groupIssues,
  groupTickable,
  hiddenSelected,
  tickable,
  type IssueFilters,
} from './issue-list-model';
import { ModalActions } from '../../../shell/modal-actions';

const READY = 'Ready';
/** The select's value for the holding column, so the choice never depends on that column's name. */
const HOLD = 'hold';

const KEPT_TEXT: Readonly<Record<LinearImportUndoResult['kept'][number]['reason'], string>> = {
  started: 'it started',
  waited_on: 'another task waits on it',
  not_open: 'it is no longer open',
};

const SKIP_TEXT: Readonly<Record<LinearSkipReason, string>> = {
  [LinearSkipReason.AlreadyTask]: 'already a task',
  [LinearSkipReason.Closed]: 'closed in Linear',
  [LinearSkipReason.Gone]: 'no longer in Linear',
  [LinearSkipReason.NoCriteria]: 'no “done when”',
  [LinearSkipReason.ProcessOnly]:
    'its “done when” only says tests pass or the like, not what changes',
  [LinearSkipReason.Unusable]: 'can’t be made into a task',
};

type Step =
  | { readonly kind: 'list' }
  | { readonly kind: 'ask' }
  | {
      readonly kind: 'done';
      readonly result: LinearImportResult;
      readonly column: string;
      readonly undone: LinearImportUndoResult | null;
    };

function ListSkeleton() {
  return (
    <Stack gap={0} data-testid="linear-issues-loading" aria-busy="true">
      {Array.from({ length: 9 }, (_, at) => (
        <Group key={at} gap="sm" px="md" h={40} wrap="nowrap">
          <Skeleton h={14} w={14} />
          <Skeleton h={12} w={52} />
          <Skeleton h={12} w={`${String(40 + ((at * 13) % 40))}%`} />
        </Group>
      ))}
    </Stack>
  );
}

/**
 * Import From Linear: the project's open issues as a list to filter and tick, each becoming a task in its own
 * words. A task whose issue says nothing about when it is done asks for a line first.
 */
export function ImportLinearModal({
  project,
  opened,
  onClose,
  onOpenTask,
}: {
  readonly project: ProjectViewDto;
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onOpenTask: (taskId: TaskId) => void;
}) {
  const issues = useLinearIssues(project.id, opened);
  const columns = useBoardColumns(project.id);
  const importIssues = useImportLinearIssues(project.id);
  const undo = useUndoLinearImport(project.id);
  const planOf = useImportFromLinear(project.id);
  const openSession = useOpenSession();
  const navigate = useNavigate();

  // Milestone, status, label and assignee are remembered per project; the search text is not, since a key pasted
  // last time would hide the list on the next open.
  const [remembered, remember] = useLocalStorage<Omit<IssueFilters, 'query'>>({
    key: `tendb.linear-import.filters.${project.id}`,
    defaultValue: EMPTY_FILTERS,
    getInitialValueInEffect: false,
  });
  const [query, setQuery] = useState('');
  const filters = useMemo<IssueFilters>(
    () => ({ ...EMPTY_FILTERS, ...remembered, query }),
    [remembered, query],
  );
  const setFilters = (next: IssueFilters) => {
    setQuery(next.query);
    remember({
      milestone: next.milestone,
      status: next.status,
      label: next.label,
      assignee: next.assignee,
    });
  };
  const [target, setTarget] = useLocalStorage({
    key: `tendb.linear-import.target.${project.id}`,
    defaultValue: '',
    getInitialValueInEffect: false,
  });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [peeked, setPeeked] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [confirming, setConfirming] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const running = useRef(false);

  const all = issues.data?.issues;
  const choices = useMemo(() => choicesOf(all ?? []), [all]);
  const visible = useMemo(() => filterIssues(all ?? [], filters), [all, filters]);
  const groups = useMemo(() => groupIssues(visible), [visible]);
  const byId = useMemo(() => new Map((all ?? []).map((issue) => [issue.id, issue])), [all]);
  // An issue that left the list on a refresh, or became a task meanwhile, is no longer chosen.
  const chosen = useMemo(
    () => [...selected].flatMap((id) => byId.get(id) ?? []).filter(tickable),
    [selected, byId],
  );
  const hidden = hiddenSelected(new Set(chosen.map((issue) => issue.id)), visible);
  const overLimit = chosen.length > LINEAR_IMPORT_MAX;
  const missing = chosen.filter((issue) => issue.criteria.length === 0);

  const searchHint = all === undefined || all.length === 0 ? 'Search' : 'Search or paste keys';
  // A project with no column gets an Icebox from the daemon, so the choice is always there.
  const holdingName =
    (
      columns.data?.find((c) => c.name.toLowerCase() === DEFAULT_BOARD_COLUMN.toLowerCase()) ??
      columns.data?.[0]
    )?.name ?? DEFAULT_BOARD_COLUMN;
  const parks = target !== READY;

  const failed = issues.isError && issues.data === undefined;
  const keyProblem =
    issues.error instanceof DaemonRequestError && issues.error.status === 409
      ? issues.error.message
      : null;
  const dirty = chosen.length > 0 || Object.values(typed).some((line) => line.trim() !== '');
  const close = () => {
    // A running import commits, and a Plan session opens from here, so the form stays until either answers.
    if (importIssues.isPending || planOf.isPending || confirming) return;
    if (step.kind !== 'done' && dirty) setConfirming(true);
    else onClose();
  };

  // An old error is about an old choice: it goes when the ticks change or a refresh answers.
  const forgetErrors = () => {
    if (importIssues.isError) importIssues.reset();
    if (planOf.isError) planOf.reset();
  };

  const toggle = (issue: LinearIssueRow) => {
    if (!tickable(issue)) return;
    forgetErrors();
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(issue.id)) next.delete(issue.id);
      else next.add(issue.id);
      return next;
    });
  };
  const toggleGroup = (
    group: { rows: readonly LinearIssueRow[]; key: string; heading: string },
    on: boolean,
  ) => {
    forgetErrors();
    setSelected((current) => {
      const next = new Set(current);
      for (const issue of groupTickable(group, visible)) {
        if (on) next.add(issue.id);
        else next.delete(issue.id);
      }
      return next;
    });
  };

  const run = (leaveOut: ReadonlySet<string>) => {
    // A second press while the first import runs would only find every issue already a task.
    if (running.current || importIssues.isPending || planOf.isPending) return;
    const send = chosen.filter((issue) => !leaveOut.has(issue.id));
    if (send.length === 0) return;
    running.current = true;
    // One error line shows both actions' failures, so each starts without the other's.
    planOf.reset();
    importIssues.mutate(
      {
        park: parks,
        issues: send.map((issue) => {
          const line = (typed[issue.id] ?? '').trim();
          return line === '' ? { id: issue.id } : { id: issue.id, criteria: [line] };
        }),
      },
      {
        onSettled: () => {
          running.current = false;
        },
        onSuccess: (result) => {
          setStep({ kind: 'done', result, column: result.parkedIn ?? READY, undone: null });
        },
      },
    );
  };

  const filterSelect = (
    label: string,
    value: string,
    data: readonly { value: string; label: string }[],
    set: (value: string) => void,
    width: number,
    disabled = false,
  ) => (
    <Select
      aria-label={label}
      size="sm"
      w={width}
      allowDeselect={false}
      comboboxProps={{ withinPortal: true, width: 'max-content', position: 'bottom-start' }}
      styles={{ input: { textOverflow: 'ellipsis' } }}
      disabled={disabled}
      data={[...data]}
      value={value}
      onChange={(next) => {
        set(next ?? '');
      }}
    />
  );

  const title = 'Import From Linear';
  let body: React.ReactNode;
  let actions: React.ReactNode;

  if (step.kind === 'done') {
    const { result } = step;
    const made = result.created.length;
    const undone = step.undone;
    // Every issue was already a task: an earlier import made them, or the answer to this one was lost.
    const allThere =
      made === 0 &&
      result.skipped.length > 0 &&
      result.skipped.every((skip) => skip.reason === LinearSkipReason.AlreadyTask);
    const open = (taskId: TaskId) => {
      onClose();
      onOpenTask(taskId);
    };
    body = (
      <Stack
        align="center"
        justify="center"
        gap="sm"
        px="md"
        ta="center"
        style={{ flex: 1, overflowY: 'auto' }}
        data-testid="linear-import-done"
      >
        <Text fw={600} size="lg">
          {undone !== null
            ? `${String(undone.removed.length)} task${undone.removed.length === 1 ? '' : 's'} removed`
            : allThere
              ? 'Already on the Board'
              : made === 0
                ? 'No tasks added'
                : `${String(made)} task${made === 1 ? '' : 's'} added to ${step.column}`}
        </Text>
        {undone === null && made > 0 ? (
          step.result.parkedIn === null ? (
            project.autoStart ? (
              <Text c="dimmed" size="sm">
                Auto-start may begin these.
              </Text>
            ) : null
          ) : (
            <Text c="dimmed" size="sm">
              Nothing starts until you move one to Ready.
            </Text>
          )
        ) : undone !== null && undone.kept.length > 0 ? (
          <Stack gap={2} data-testid="linear-import-kept">
            <Text c="dimmed" size="sm">
              {undone.kept.length === 1 ? 'This one stayed:' : 'These stayed:'}
            </Text>
            {undone.kept.map((kept) => {
              const name = result.created.find((c) => c.taskId === kept.taskId)?.key ?? 'A task';
              return (
                <Text key={kept.taskId} size="xs" c="dimmed">
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    aria-label={`Open the task for ${name}`}
                    onClick={() => {
                      open(kept.taskId);
                    }}
                  >
                    {name}
                  </Anchor>
                  : {KEPT_TEXT[kept.reason]}
                </Text>
              );
            })}
          </Stack>
        ) : null}
        {undone === null && made > 0 && result.waitsOutside.length > 0 ? (
          <Text size="xs" c="dimmed" data-testid="linear-import-waits">
            {result.waitsOutside
              .map((w) => `${w.key} also waits on ${w.blockedBy}, which isn’t here`)
              .join('; ')}
            .
          </Text>
        ) : null}
        {allThere && undone === null ? (
          <Text c="dimmed" size="sm">
            {result.skipped.length === 1
              ? 'This issue is already a task here.'
              : 'These issues are already tasks here.'}
          </Text>
        ) : null}
        {result.skipped.length > 0 && undone === null ? (
          <Stack gap={2} data-testid="linear-import-skipped">
            {allThere ? null : (
              <Text size="sm" fw={500}>
                {String(result.skipped.length)} skipped
              </Text>
            )}
            {result.skipped.map((skip) => {
              const name = skip.key ?? 'An issue';
              const there = skip.taskId;
              return (
                <Text key={skip.id} size="xs" c="dimmed">
                  {there === null ? (
                    name
                  ) : (
                    <Anchor
                      component="button"
                      type="button"
                      size="xs"
                      aria-label={`Open the task for ${name}`}
                      onClick={() => {
                        open(there);
                      }}
                    >
                      {name}
                    </Anchor>
                  )}
                  : {SKIP_TEXT[skip.reason]}
                </Text>
              );
            })}
          </Stack>
        ) : null}
        {result.leftOutEdges.length > 0 && undone === null ? (
          <Text size="xs" c="dimmed">
            {result.leftOutEdges.map((e) => `${e.key} doesn’t wait on ${e.blockedBy}`).join('; ')}:
            they would wait on each other.
          </Text>
        ) : null}
      </Stack>
    );
    actions = (
      <>
        {undone === null && made > 0 ? (
          <Button
            variant="default"
            loading={undo.isPending}
            onClick={() => {
              undo.mutate(
                result.created.map((c) => c.taskId),
                {
                  onSuccess: (outcome) => {
                    setStep({ ...step, undone: outcome });
                  },
                },
              );
            }}
          >
            Undo
          </Button>
        ) : null}
        <Button onClick={onClose}>{allThere ? 'Close' : 'Show on the Board'}</Button>
      </>
    );
  } else if (step.kind === 'ask') {
    const left = missing.filter((issue) => (typed[issue.id] ?? '').trim() === '');
    // Leaving out every chosen issue would send nothing: the other choice is to type a line or go back.
    const rest = chosen.length - left.length;
    body = (
      <Stack gap="md" p="md" style={{ flex: 1, overflowY: 'auto' }} data-testid="linear-import-ask">
        <Text size="sm" c="dimmed">
          {missing.length === 1
            ? 'This issue doesn’t say. One line is enough.'
            : 'These issues don’t say. One line each is enough.'}
        </Text>
        {missing.map((issue, at) => (
          <Stack key={issue.id} gap={6}>
            <UnstyledButton
              aria-expanded={asking === issue.id}
              aria-label={`${issue.key} ${issue.title}`}
              onClick={() => {
                setAsking(asking === issue.id ? null : issue.id);
              }}
              style={{ textAlign: 'left' }}
            >
              <Text size="sm" {...(asking === issue.id ? {} : { lineClamp: 1 })}>
                <Text span c="dimmed" size="sm">
                  {issue.key}{' '}
                </Text>
                {issue.title}
              </Text>
            </UnstyledButton>
            {asking === issue.id ? (
              <Stack gap={2} data-testid={`linear-ask-text-${issue.key}`}>
                {issue.labels.length === 0 ? null : (
                  <Text size="xs" c="dimmed">
                    {issue.labels.join(' · ')}
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {[issue.status.name, issue.milestone?.name, issue.assignee?.name]
                    .filter((part): part is string => part !== undefined && part !== '')
                    .join(' · ')}
                </Text>
                {issue.why === '' ? null : <Text size="sm">{issue.why}</Text>}
                <Anchor size="xs" href={issue.url} target="_blank" rel="noreferrer">
                  Open in Linear
                </Anchor>
              </Stack>
            ) : null}
            <TextInput
              aria-label={`Done when, ${issue.key}`}
              placeholder="Done when…"
              // The question is the whole step, so its first field takes the focus the list's search had.
              // oxlint-disable-next-line jsx-a11y/no-autofocus
              autoFocus={at === 0}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                const fields = [
                  ...(event.currentTarget
                    .closest('[data-testid="linear-import-ask"]')
                    ?.querySelectorAll('input') ?? []),
                ];
                const next = fields[fields.indexOf(event.currentTarget) + 1];
                if (next !== undefined) next.focus();
                else if (left.length === 0) run(new Set());
              }}
              value={typed[issue.id] ?? ''}
              onChange={(event) => {
                // Read now: the updater runs after the event is over, when `currentTarget` is gone.
                const { value } = event.currentTarget;
                setTyped((current) => ({ ...current, [issue.id]: value }));
              }}
            />
          </Stack>
        ))}
      </Stack>
    );
    actions = (
      <>
        <Button
          variant="default"
          onClick={() => {
            setStep({ kind: 'list' });
          }}
        >
          Back
        </Button>
        <Button
          variant="default"
          loading={planOf.isPending}
          disabled={importIssues.isPending}
          onClick={() => {
            importIssues.reset();
            planOf.mutate(
              missing.map((issue) => issue.id),
              {
                onSuccess: (chat) => {
                  onClose();
                  void openSession(chat.id);
                },
              },
            );
          }}
        >
          {missing.length === 1 ? 'Plan This' : 'Plan These'}
        </Button>
        <Button
          variant="default"
          disabled={importIssues.isPending || planOf.isPending || rest === 0}
          onClick={() => {
            run(new Set(left.map((issue) => issue.id)));
          }}
        >
          {left.length === 1 ? 'Leave It Out' : 'Leave Them Out'}
        </Button>
        <Button
          loading={importIssues.isPending}
          disabled={left.length > 0}
          onClick={() => {
            run(new Set());
          }}
        >
          {importLabel(chosen.length)}
        </Button>
      </>
    );
  } else {
    body = (
      <Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
        {failed ? null : (
          <Group gap="xs" px="md" py="sm" wrap="wrap">
            <TextInput
              aria-label="Search issues"
              placeholder={searchHint}
              disabled={issues.data === undefined}
              style={{ flex: '1 1 200px', minWidth: 200 }}
              value={filters.query}
              onChange={(event) => {
                setFilters({ ...filters, query: event.currentTarget.value });
              }}
            />
            {filterSelect(
              'Milestone',
              filters.milestone,
              [
                { value: '', label: 'All milestones' },
                ...choices.milestones.map((m) => ({ value: m, label: m })),
              ],
              (milestone) => {
                setFilters({ ...filters, milestone });
              },
              200,
              issues.data === undefined,
            )}
            {filterSelect(
              'Status',
              filters.status,
              [
                { value: STATUS_TODO, label: 'Backlog and Todo' },
                { value: STATUS_ALL, label: 'All open' },
                ...choices.statuses.map((s) => ({ value: s, label: s })),
              ],
              (status) => {
                setFilters({ ...filters, status });
              },
              180,
              issues.data === undefined,
            )}
            {filterSelect(
              'Label',
              filters.label,
              [
                { value: '', label: 'Any label' },
                ...choices.labels.map((l) => ({ value: l, label: l })),
                ...choices.labels.map((l) => ({ value: `${HIDE_LABEL}${l}`, label: `Hide ${l}` })),
              ],
              (label) => {
                setFilters({ ...filters, label });
              },
              150,
              issues.data === undefined,
            )}
            {filterSelect(
              'Assignee',
              filters.assignee,
              [
                { value: '', label: 'Anyone' },
                { value: 'me', label: 'Me' },
                { value: 'none', label: 'Unassigned' },
                ...choices.assignees.map((a) => ({ value: a, label: a })),
              ],
              (assignee) => {
                setFilters({ ...filters, assignee });
              },
              130,
              issues.data === undefined,
            )}
          </Group>
        )}
        <Box
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            borderTop: '1px solid var(--mantine-color-default-border)',
          }}
        >
          {issues.isError && issues.data !== undefined ? (
            <Group
              gap="sm"
              px="md"
              py={6}
              wrap="nowrap"
              justify="space-between"
              data-testid="linear-refresh-failed"
              style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
            >
              <Text size="xs" c="red">
                Couldn’t refresh: {issues.error.message} The list below is from{' '}
                {new Date(issues.dataUpdatedAt).toLocaleTimeString([], { timeStyle: 'short' })}.
              </Text>
              <Button
                variant="default"
                size="compact-xs"
                loading={issues.isFetching}
                onClick={() => {
                  void issues.refetch();
                }}
              >
                Try Again
              </Button>
            </Group>
          ) : null}
          {issues.isPending ? (
            <ListSkeleton />
          ) : failed ? (
            <Stack align="center" justify="center" gap="sm" p="xl" style={{ flex: 1 }}>
              {keyProblem === null ? (
                <>
                  <Text size="sm" ta="center">
                    {issues.error.message}
                  </Text>
                  <Button
                    variant="default"
                    onClick={() => {
                      void issues.refetch();
                    }}
                  >
                    Try Again
                  </Button>
                </>
              ) : (
                <>
                  <Text size="sm" ta="center">
                    {keyProblem}
                  </Text>
                  <Button
                    onClick={() => {
                      onClose();
                      void navigate({
                        to: '/settings/$section',
                        params: { section: SettingsSectionKey.Linear },
                      });
                    }}
                  >
                    Replace Key
                  </Button>
                </>
              )}
            </Stack>
          ) : visible.length === 0 ? (
            <Stack align="center" justify="center" gap="xs" p="xl" style={{ flex: 1 }}>
              <Text size="sm" c="dimmed">
                {all?.length === 0 ? 'No open issues.' : 'No issue matches.'}
              </Text>
              {all !== undefined && all.length > 0 ? (
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => {
                    setFilters({ ...EMPTY_FILTERS, query: filters.query, status: STATUS_ALL });
                  }}
                >
                  Clear Filters
                </Button>
              ) : null}
            </Stack>
          ) : (
            <IssueList
              groups={groups}
              listed={visible}
              selected={selected}
              opened={peeked}
              onToggle={toggle}
              onToggleGroup={toggleGroup}
              onPeek={setPeeked}
              onOpenTask={(issue) => {
                if (issue.taskId === null) return;
                onClose();
                onOpenTask(issue.taskId);
              }}
            />
          )}
          {issues.data?.truncated === true ? (
            <Text
              size="xs"
              c="dimmed"
              px="md"
              py="sm"
              data-testid="linear-issues-cut"
              style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
            >
              {cutText(issues.data.cutBy)} The newest {String(issues.data.issues.length)} open
              issues are shown.
            </Text>
          ) : null}
        </Box>
      </Stack>
    );
    // A failed read has nothing to add to, plan or import: its body carries the one thing to do.
    actions = failed ? null : (
      <>
        <Group gap={6} wrap="nowrap">
          <Text size="sm" c="dimmed">
            Add to
          </Text>
          <Select
            aria-label="Add to"
            size="sm"
            w={120}
            allowDeselect={false}
            disabled={columns.isPending}
            data={[
              { value: HOLD, label: holdingName },
              { value: READY, label: READY },
            ]}
            value={parks ? HOLD : READY}
            onChange={(next) => {
              setTarget(next === READY ? READY : '');
            }}
          />
          {!parks && project.autoStart ? (
            <Text size="xs" c="dimmed">
              Auto-start may begin these.
            </Text>
          ) : null}
        </Group>
        <Button
          variant="default"
          disabled={chosen.length === 0 || overLimit || planOf.isPending || importIssues.isPending}
          loading={planOf.isPending}
          onClick={() => {
            importIssues.reset();
            planOf.mutate(
              chosen.map((issue) => issue.id),
              {
                onSuccess: (chat) => {
                  onClose();
                  void openSession(chat.id);
                },
              },
            );
          }}
        >
          Plan With These
        </Button>
        <Button
          loading={importIssues.isPending}
          // The column is read first: with it unknown, an import could land on the Board to start.
          disabled={chosen.length === 0 || overLimit || columns.isPending || planOf.isPending}
          onClick={() => {
            if (missing.length > 0) setStep({ kind: 'ask' });
            else run(new Set());
          }}
        >
          {importLabel(chosen.length)}
        </Button>
      </>
    );
  }

  const workspace = issues.data?.workspaceName;
  const untouched = visible.filter(tickable).length;
  const summary =
    step.kind !== 'list' || issues.data === undefined ? null : (
      <Text size="sm" c="dimmed" data-testid="linear-selected-count">
        {chosen.length > 0
          ? `${String(chosen.length)} selected${hidden > 0 ? `, ${String(hidden)} hidden by filters` : ''}${overLimit ? `, ${String(LINEAR_IMPORT_MAX)} at a time` : ''}`
          : visible.length > 0 && untouched === 0
            ? 'All of these are already on the Board'
            : `${String(visible.length)} issue${visible.length === 1 ? '' : 's'}`}
      </Text>
    );
  return (
    <>
      <ImportFrame
        opened={opened}
        onClose={close}
        title={
          step.kind === 'ask'
            ? missing.length === 1
              ? 'When is this done?'
              : 'When are these done?'
            : workspace === undefined
              ? title
              : `${title}  ·  ${workspace}`
        }
        refresh={
          step.kind === 'list'
            ? {
                busy: issues.isFetching,
                updatedAt: issues.dataUpdatedAt,
                run: () => {
                  void issues.refetch().then((read) => {
                    if (read.isSuccess) forgetErrors();
                  });
                },
              }
            : null
        }
        summary={summary}
        error={
          step.kind !== 'done' && planOf.isError
            ? planOf.error.message
            : importIssues.isError
              ? importIssues.error.message
              : step.kind === 'done' && undo.isError
                ? undo.error.message
                : null
        }
        actions={actions}
      >
        {body}
      </ImportFrame>
      {confirming ? (
        <Modal
          opened
          onClose={() => {
            setConfirming(false);
          }}
          title="Discard your selection?"
          size="sm"
          centered
        >
          <ModalActions>
            <Button
              variant="default"
              onClick={() => {
                setConfirming(false);
              }}
            >
              Keep Editing
            </Button>
            <Button
              color="red"
              onClick={() => {
                setConfirming(false);
                onClose();
              }}
            >
              Discard
            </Button>
          </ModalActions>
        </Modal>
      ) : null}
    </>
  );
}

function cutText(cutBy: 'count' | 'rate' | 'time' | null): string {
  if (cutBy === 'rate') return 'Linear’s rate limit was reached, so the list is cut short.';
  if (cutBy === 'time') return 'Linear didn’t answer in time, so the list is cut short.';
  return 'The list is cut short at its size limit.';
}

function importLabel(count: number): string {
  return count === 0 ? 'Import' : `Import ${String(count)} Task${count === 1 ? '' : 's'}`;
}
