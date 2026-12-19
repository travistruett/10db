import {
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
} from '@mantine/core';
import { useLocalStorage } from '@mantine/hooks';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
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

const READY = 'Ready';

const SKIP_TEXT: Readonly<Record<LinearSkipReason, string>> = {
  [LinearSkipReason.AlreadyTask]: 'already a task',
  [LinearSkipReason.Closed]: 'closed in Linear',
  [LinearSkipReason.Gone]: 'no longer in Linear',
  [LinearSkipReason.NoCriteria]: 'no “done when”',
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

  const [filters, setFilters] = useLocalStorage<IssueFilters>({
    key: `tendb.linear-import.filters.${project.id}`,
    defaultValue: EMPTY_FILTERS,
    getInitialValueInEffect: false,
  });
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

  const all = issues.data?.issues;
  const choices = useMemo(() => choicesOf(all ?? []), [all]);
  const visible = useMemo(() => filterIssues(all ?? [], filters), [all, filters]);
  const groups = useMemo(() => groupIssues(visible), [visible]);
  const byId = useMemo(() => new Map((all ?? []).map((issue) => [issue.id, issue])), [all]);
  const chosen = useMemo(() => [...selected].flatMap((id) => byId.get(id) ?? []), [selected, byId]);
  const hidden = hiddenSelected(selected, visible);
  const missing = chosen.filter((issue) => issue.criteria.length === 0);

  const keys = (all ?? []).slice(0, 2).map((issue) => issue.key);
  const searchHint = keys.length === 0 ? 'Search' : `Search, or paste ${keys.join(', ')}`;
  const holding = columns.data?.[0]?.name ?? null;
  const holdingName =
    columns.data === undefined
      ? null
      : ((columns.data.find((c) => c.name.toLowerCase() === 'icebox') ?? columns.data[0])?.name ??
        holding);
  const column = holdingName === null || target === READY ? READY : holdingName;

  const keyProblem =
    issues.error instanceof DaemonRequestError && issues.error.status === 409
      ? issues.error.message
      : null;
  const dirty = selected.size > 0 || Object.values(typed).some((line) => line.trim() !== '');
  const close = () => {
    if (step.kind !== 'done' && dirty) setConfirming(true);
    else onClose();
  };

  const toggle = (issue: LinearIssueRow) => {
    if (!tickable(issue)) return;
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
    const send = chosen.filter((issue) => !leaveOut.has(issue.id));
    if (send.length === 0) return;
    importIssues.mutate(
      {
        park: column !== READY,
        issues: send.map((issue) => {
          const line = (typed[issue.id] ?? '').trim();
          return line === '' ? { id: issue.id } : { id: issue.id, criteria: [line] };
        }),
      },
      {
        onSuccess: (result) => {
          setStep({ kind: 'done', result, column, undone: null });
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
  ) => (
    <Select
      aria-label={label}
      size="sm"
      w={width}
      allowDeselect={false}
      comboboxProps={{ withinPortal: true }}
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
          {undone === null
            ? `${String(made)} task${made === 1 ? '' : 's'} added to ${step.column}`
            : `${String(undone.removed.length)} task${undone.removed.length === 1 ? '' : 's'} removed`}
        </Text>
        {undone === null ? (
          step.column === READY ? (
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
        ) : undone.kept.length > 0 ? (
          <Text c="dimmed" size="sm">
            {String(undone.kept.length)} stayed: they started, or another task waits on them.
          </Text>
        ) : null}
        {result.skipped.length > 0 && undone === null ? (
          <Stack gap={2} data-testid="linear-import-skipped">
            <Text size="sm" fw={500}>
              {String(result.skipped.length)} skipped
            </Text>
            {result.skipped.map((skip) => (
              <Text key={skip.id} size="xs" c="dimmed">
                {skip.key ?? 'An issue'}: {SKIP_TEXT[skip.reason]}
              </Text>
            ))}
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
        <Button onClick={onClose}>Show on the Board</Button>
      </>
    );
  } else if (step.kind === 'ask') {
    const left = missing.filter((issue) => (typed[issue.id] ?? '').trim() === '');
    body = (
      <Stack gap="md" p="md" style={{ flex: 1, overflowY: 'auto' }} data-testid="linear-import-ask">
        <Text size="sm" c="dimmed">
          {missing.length === 1 ? 'This issue doesn’t say.' : 'These issues don’t say.'} One line is
          enough.
        </Text>
        {missing.map((issue, at) => (
          <Stack key={issue.id} gap={6}>
            <Text size="sm">
              <Text span c="dimmed" size="sm">
                {issue.key}{' '}
              </Text>
              {issue.title}
            </Text>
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
                setTyped((current) => ({ ...current, [issue.id]: event.currentTarget.value }));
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
          disabled={importIssues.isPending}
          onClick={() => {
            run(new Set(left.map((issue) => issue.id)));
          }}
        >
          Leave It Out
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
        {issues.data === undefined ? null : (
          <Group gap="xs" px="md" py="sm" wrap="nowrap">
            <TextInput
              aria-label="Search issues"
              placeholder={searchHint}
              style={{ flex: 1, minWidth: 0 }}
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
              150,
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
            )}
            {filterSelect(
              'Label',
              filters.label,
              [
                { value: '', label: 'Any label' },
                ...choices.labels.map((l) => ({ value: l, label: l })),
              ],
              (label) => {
                setFilters({ ...filters, label });
              },
              130,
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
          {issues.isPending ? (
            <ListSkeleton />
          ) : issues.isError ? (
            <Stack align="center" justify="center" gap="xs" p="xl" style={{ flex: 1 }}>
              <Text size="sm" ta="center">
                {keyProblem ?? 'Linear couldn’t be read.'}
              </Text>
              {keyProblem === null ? (
                <Text size="xs" c="dimmed" ta="center">
                  {issues.error.message}
                </Text>
              ) : (
                <Anchor
                  size="sm"
                  renderRoot={(props) => (
                    <Link
                      {...props}
                      to="/settings/$section"
                      params={{ section: SettingsSectionKey.Linear }}
                      onClick={onClose}
                    />
                  )}
                >
                  Open This Project › Linear
                </Anchor>
              )}
              {keyProblem === null ? (
                <Button
                  variant="default"
                  onClick={() => {
                    void issues.refetch();
                  }}
                >
                  Try Again
                </Button>
              ) : null}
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
                    setFilters({ ...EMPTY_FILTERS, status: STATUS_ALL });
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
            <Text size="xs" c="dimmed" px="md" py={6} data-testid="linear-issues-cut">
              Cut short: the newest {String(issues.data.issues.length)} open issues are shown.
            </Text>
          ) : null}
        </Box>
      </Stack>
    );
    actions = (
      <>
        {holdingName === null ? null : (
          <Group gap={6} wrap="nowrap">
            <Text size="sm" c="dimmed">
              Add to
            </Text>
            <Select
              aria-label="Add to"
              size="sm"
              w={120}
              allowDeselect={false}
              data={[holdingName, READY]}
              value={column}
              onChange={(next) => {
                setTarget(next ?? '');
              }}
            />
          </Group>
        )}
        <Button
          variant="default"
          disabled={selected.size === 0 || planOf.isPending}
          onClick={() => {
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
          disabled={selected.size === 0}
          onClick={() => {
            if (missing.length > 0) setStep({ kind: 'ask' });
            else run(new Set());
          }}
        >
          {importLabel(selected.size)}
        </Button>
      </>
    );
  }

  const workspace = issues.data?.workspaceName;
  const untouched = visible.filter(tickable).length;
  const summary =
    step.kind !== 'list' || issues.data === undefined ? null : (
      <Text size="sm" c="dimmed" data-testid="linear-selected-count">
        {selected.size > 0
          ? `${String(selected.size)} selected${hidden > 0 ? `, ${String(hidden)} hidden by filters` : ''}`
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
                  void issues.refetch();
                },
              }
            : null
        }
        summary={summary}
        error={
          step.kind === 'list' && planOf.isError
            ? planOf.error.message
            : importIssues.isError
              ? importIssues.error.message
              : null
        }
        actions={actions}
      >
        {body}
      </ImportFrame>
      <Modal
        opened={confirming}
        onClose={() => {
          setConfirming(false);
        }}
        title="Discard your selection?"
        size="sm"
        centered
      >
        <Group justify="flex-end" mt="md">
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
        </Group>
      </Modal>
    </>
  );
}

function importLabel(count: number): string {
  return count === 0 ? 'Import' : `Import ${String(count)} Task${count === 1 ? '' : 's'}`;
}
