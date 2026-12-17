import {
  LinearConventionReadKind,
  LinearTransition,
  type LinearConventionRead,
  type LinearStatusConvention,
  type LinearStatusStep,
  type ProjectId,
} from '@10db/contracts';
import { Button, Group, Table, Text, TextInput } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { useReadLinearConvention } from '../../daemon/sign-in-queries';
import { SettingsCard } from './setting-row';

/** Each transition's row, in the order work moves. */
const ROWS: readonly { readonly transition: LinearTransition; readonly label: string }[] = [
  { transition: LinearTransition.Started, label: 'While work runs' },
  { transition: LinearTransition.Waiting, label: 'While it waits on someone' },
  { transition: LinearTransition.Review, label: 'When the PR opens' },
  { transition: LinearTransition.Landed, label: 'When it lands' },
  { transition: LinearTransition.Failed, label: 'When a run fails' },
  { transition: LinearTransition.Cancelled, label: "When it's cancelled" },
];

type Part = keyof LinearStatusStep;

/** The convention with one cell changed: a row left with both cells blank takes 10db's default move. */
function withCell(
  convention: LinearStatusConvention,
  transition: LinearTransition,
  part: Part,
  text: string,
): LinearStatusConvention {
  const step: LinearStatusStep = {
    state: null,
    label: null,
    ...convention[transition],
    [part]: text.trim() === '' ? null : text,
  };
  const next: LinearStatusConvention = {};
  for (const t of Object.values(LinearTransition)) {
    const kept = t === transition ? step : convention[t];
    if (kept !== undefined && (kept.state !== null || kept.label !== null)) next[t] = kept;
  }
  return next;
}

/** What the last read of the docs says, in a plain sentence. */
function readWords(read: LinearConventionRead | null, confirmed: boolean): string {
  if (read === null) return "10db hasn't read this project's docs for a convention yet.";
  if (read.kind === LinearConventionReadKind.None)
    return `10db couldn't read a convention from the docs. ${read.why} Leave rows blank to use the defaults for updates.`;
  return confirmed
    ? `Last read from ${read.source}.`
    : `Read from ${read.source}. Not used until you confirm it.`;
}

/**
 * Settings › This Project › Linear › Status Convention: the status and label a linked issue gets at each moment
 * of its task. The docs' read shows until the builder confirms it (at once) or edits a cell (through the page's
 * Save bar); a blank row takes 10db's default move.
 */
export function ProjectLinearConvention({
  projectId,
  on,
  convention,
  read,
  onEdit,
  onConfirm,
}: {
  readonly projectId: ProjectId;
  /** Whether Linear is on for the project: the docs are read on their own only then. */
  readonly on: boolean;
  /** The draft's convention; undefined while none is set. */
  readonly convention: LinearStatusConvention | undefined;
  readonly read: LinearConventionRead | null;
  readonly onEdit: (next: LinearStatusConvention) => void;
  readonly onConfirm: (found: LinearStatusConvention) => Promise<unknown>;
}) {
  const reader = useReadLinearConvention(projectId);
  const asked = useRef(false);
  const { mutate } = reader;
  // The first visit with Linear on and nothing read or set reads the docs once.
  useEffect(() => {
    if (asked.current || !on || read !== null || convention !== undefined) return;
    asked.current = true;
    mutate();
  }, [on, read, convention, mutate]);

  const found = read?.kind === LinearConventionReadKind.Found ? read.convention : undefined;
  const shown = convention ?? found ?? {};
  return (
    <SettingsCard
      title="Status Convention"
      description={readWords(read, convention !== undefined)}
      help="A blank row takes 10db's default move. A blank status beside a label leaves the status as it is."
      action={
        <Group gap="xs">
          {convention === undefined && found !== undefined ? (
            <Button size="compact-sm" onClick={() => void onConfirm(found)}>
              Confirm
            </Button>
          ) : null}
          <Button
            variant="default"
            size="compact-sm"
            loading={reader.isPending}
            onClick={() => {
              reader.mutate();
            }}
          >
            {read === null ? 'Read From Docs' : 'Read Again'}
          </Button>
        </Group>
      }
    >
      {reader.isError ? (
        <Text size="xs" c="red">
          {reader.error.message}
        </Text>
      ) : null}
      <Table aria-label="Status Convention" verticalSpacing={4}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Moment</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th>Label</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {ROWS.map(({ transition, label }) => (
            <Table.Tr key={transition}>
              <Table.Td>
                <Text size="sm">{label}</Text>
              </Table.Td>
              {(['state', 'label'] as const).map((part) => (
                <Table.Td key={part}>
                  <TextInput
                    size="xs"
                    aria-label={`${label} ${part === 'state' ? 'Status' : 'Label'}`}
                    placeholder={part === 'state' ? 'Default' : 'None'}
                    value={shown[transition]?.[part] ?? ''}
                    onChange={(event) => {
                      onEdit(withCell(shown, transition, part, event.currentTarget.value));
                    }}
                  />
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </SettingsCard>
  );
}
