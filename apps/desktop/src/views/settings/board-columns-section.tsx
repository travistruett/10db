import type { BoardStatus } from '@10db/contracts';
import {
  BoardColumnName,
  SYSTEM_COLUMN_LABEL,
  type BoardColumnDto,
  type BoardColumnId,
  type ProjectDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  VisuallyHidden,
} from '@mantine/core';
import { IconArrowDown, IconArrowUp, IconPencil, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import {
  useBoardColumns,
  useCreateBoardColumn,
  useDeleteBoardColumn,
  usePatchBoardColumn,
  useTasks,
  useWorkstreams,
} from '../../daemon/queries';
import { SYSTEM_COLUMNS } from '../board/board-layout';
import { SYSTEM_HINT } from '../board/column-hints';
import { shownStatus } from '../board/column-of';
import { RaisedPanel } from '../../shell/raised-panel';
import { SettingsPageHeader } from './settings-page';
import { SettingsSectionKey } from './sections';
import { ModalActions } from '../../shell/modal-actions';
import { StackingTable } from '../../shell/record-table';

const PLANNED = 'planned';

function DeleteColumn({
  column,
  columns,
  parked,
  onClose,
}: {
  readonly column: BoardColumnDto;
  readonly columns: readonly BoardColumnDto[];
  /** How many tasks the column holds; the dialog only opens once that is known. */
  readonly parked: number;
  readonly onClose: () => void;
}) {
  const remove = useDeleteBoardColumn();
  const [target, setTarget] = useState<string | null>(null);
  const others = columns.filter((c) => c.id !== column.id);
  // The Select offers only these IDs and PLANNED, so the lookup gives back the branded ID without a cast.
  const byId = new Map<string, BoardColumnId>(others.map((c) => [c.id, c.id]));
  // No tasks to place means 'planned' is harmless; otherwise an unresolved choice stays undefined and blocks the delete.
  const moveTasksTo: BoardColumnId | typeof PLANNED | undefined =
    parked === 0 || target === PLANNED ? PLANNED : target === null ? undefined : byId.get(target);
  return (
    <Modal opened onClose={onClose} title={`Delete ${column.name}`}>
      <Stack>
        {parked > 0 ? (
          <>
            <Text size="sm">{`${column.name} holds ${String(parked)} task${parked === 1 ? '' : 's'}. Where should ${parked === 1 ? 'it' : 'they'} go?`}</Text>
            <Select
              label="Move Its Tasks To"
              data={[
                ...others.map((c) => ({ value: c.id, label: c.name })),
                { value: PLANNED, label: 'Planned (Backlog or Ready)' },
              ]}
              value={target}
              onChange={setTarget}
            />
          </>
        ) : (
          <Text size="sm">{`${column.name} is empty.`}</Text>
        )}
        {remove.error ? (
          <Alert color="red" title="Couldn't delete the column">
            {remove.error.message}
          </Alert>
        ) : null}
        <ModalActions>
          <Button variant="default" onClick={onClose}>
            Keep It
          </Button>
          <Button
            color="red"
            disabled={moveTasksTo === undefined}
            loading={remove.isPending}
            onClick={() => {
              if (moveTasksTo !== undefined)
                remove.mutate({ id: column.id, moveTasksTo }, { onSuccess: onClose });
            }}
          >
            Delete Column
          </Button>
        </ModalActions>
      </Stack>
    </Modal>
  );
}

/** The project's human columns: add, rename, reorder, delete. */
export function BoardColumnsSection({ project }: { readonly project: ProjectDto }) {
  const columns = useBoardColumns(project.id);
  const tasks = useTasks(project.id);
  const runs = useWorkstreams({ active: false });
  const create = useCreateBoardColumn(project.id);
  const patch = usePatchBoardColumn();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    readonly id: BoardColumnId;
    readonly name: string;
    readonly error: string | null;
  } | null>(null);
  const [deleting, setDeleting] = useState<BoardColumnDto | null>(null);
  const runById = new Map((runs.data ?? []).map((run) => [run.id, run]));
  const list = [...(columns.data ?? [])].sort((a, b) => a.position - b.position);
  const parkedIn = (id: BoardColumnId) =>
    (tasks.data ?? []).filter((t) => t.boardColumnId === id).length;
  const inState = (status: BoardStatus) =>
    (tasks.data ?? []).filter(
      (t) =>
        t.boardColumnId === null &&
        shownStatus(t, t.workstreamId === null ? undefined : runById.get(t.workstreamId)) ===
          status,
    ).length;

  function add() {
    const parsed = BoardColumnName.safeParse(name);
    if (!parsed.success) {
      setNameError(parsed.error.issues[0]?.message ?? 'Enter a name');
      return;
    }
    setNameError(null);
    create.mutate(
      { name: parsed.data },
      {
        onSuccess: () => {
          setName('');
        },
      },
    );
  }

  /** The same check as `add`, with the message on the rename field. */
  function rename(id: BoardColumnId, typed: string) {
    const parsed = BoardColumnName.safeParse(typed);
    if (!parsed.success) {
      setRenaming({ id, name: typed, error: parsed.error.issues[0]?.message ?? 'Enter a name' });
      return;
    }
    setRenaming({ id, name: typed, error: null });
    patch.mutate(
      { id, patch: { name: parsed.data } },
      {
        onSuccess: () => {
          setRenaming(null);
        },
      },
    );
  }

  return (
    <Stack gap="md">
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.BoardColumns}
        project={project}
        actions={
          <Group align="flex-start" gap="xs" wrap="nowrap">
            <TextInput
              aria-label="New Column"
              placeholder="New column name"
              value={name}
              error={nameError}
              onChange={(e) => {
                setName(e.currentTarget.value);
              }}
            />
            <Button onClick={add} loading={create.isPending}>
              Add Column
            </Button>
          </Group>
        }
      />
      {/* Your columns first, as on the board, then the state columns: listed so the order matches the
          board, but fixed, because their order is the order work moves in. */}
      <RaisedPanel>
        <StackingTable minWidth={520}>
          <Table aria-label="Board columns" verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={72}>
                  <VisuallyHidden>Order</VisuallyHidden>
                </Table.Th>
                <Table.Th>Name</Table.Th>
                <Table.Th w={80} ta="right">
                  Tasks
                </Table.Th>
                <Table.Th w={160} ta="right">
                  <VisuallyHidden>Actions</VisuallyHidden>
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {list.map((column, i) => (
                <Table.Tr key={column.id}>
                  <Table.Td>
                    <Group gap={2} wrap="nowrap">
                      <ActionIcon
                        variant="subtle"
                        aria-label={`Move ${column.name} up`}
                        disabled={i === 0}
                        onClick={() => {
                          patch.mutate({ id: column.id, patch: { position: i - 1 } });
                        }}
                      >
                        <IconArrowUp size={16} stroke={1.5} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        aria-label={`Move ${column.name} down`}
                        disabled={i === list.length - 1}
                        onClick={() => {
                          patch.mutate({ id: column.id, patch: { position: i + 1 } });
                        }}
                      >
                        <IconArrowDown size={16} stroke={1.5} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                  <Table.Td data-lead="">
                    {renaming?.id === column.id ? (
                      <Group gap="xs">
                        <TextInput
                          size="sm"
                          aria-label={`Name for ${column.name}`}
                          value={renaming.name}
                          error={renaming.error}
                          onChange={(e) => {
                            setRenaming({ ...renaming, name: e.currentTarget.value });
                          }}
                        />
                        <Button
                          size="xs"
                          onClick={() => {
                            rename(column.id, renaming.name);
                          }}
                        >
                          Save Name
                        </Button>
                      </Group>
                    ) : (
                      <>
                        <Text size="sm">{column.name}</Text>
                      </>
                    )}
                  </Table.Td>
                  <Table.Td data-label="Tasks" ta="right">
                    {parkedIn(column.id)}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <ActionIcon
                        variant="subtle"
                        aria-label={`Rename ${column.name}`}
                        onClick={() => {
                          setRenaming({ id: column.id, name: column.name, error: null });
                        }}
                      >
                        <IconPencil size={16} stroke={1.5} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        aria-label={`Delete ${column.name}`}
                        disabled={!tasks.isSuccess}
                        onClick={() => {
                          setDeleting(column);
                        }}
                      >
                        <IconTrash size={16} stroke={1.5} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
              {SYSTEM_COLUMNS.map((status) => (
                <Table.Tr key={status} c="dimmed">
                  <Table.Td />
                  <Table.Td data-lead="">
                    <Text size="sm">{SYSTEM_COLUMN_LABEL[status]}</Text>
                    <Text size="xs" c="dimmed">
                      {SYSTEM_HINT[status]}
                    </Text>
                  </Table.Td>
                  <Table.Td data-label="Tasks" ta="right">
                    {inState(status)}
                  </Table.Td>
                  <Table.Td />
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </StackingTable>
      </RaisedPanel>
      {patch.error ? (
        <Alert color="red" title="Couldn't change the column">
          {patch.error.message}
        </Alert>
      ) : null}
      {create.error ? (
        <Alert color="red" title="Couldn't add the column">
          {create.error.message}
        </Alert>
      ) : null}
      {deleting && tasks.isSuccess ? (
        <DeleteColumn
          column={deleting}
          columns={list}
          parked={parkedIn(deleting.id)}
          onClose={() => {
            setDeleting(null);
          }}
        />
      ) : null}
    </Stack>
  );
}
