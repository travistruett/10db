import {
  LinearConventionReadKind,
  LinearTransition,
  type LinearConventionRead,
  type LinearStatusConvention,
  type LinearStatusStep,
  type ProjectId,
} from '@10db/contracts';
import { Button, Group, Table, Text, TextInput } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { useReadLinearConvention } from '../../daemon/sign-in-queries';
import { StackingTable } from '../../shell/record-table';
import { SettingsCard } from './setting-row';

const NO_CHANGE = 'No change';

/**
 * Each transition's row, in the order work moves. `usual` is the name most teams give the status 10db's default
 * picks by type (`reporter-status.ts` in the daemon), shown where the builder has named none.
 */
const ROWS: readonly {
  readonly transition: LinearTransition;
  readonly label: string;
  readonly usual: string;
}[] = [
  { transition: LinearTransition.Started, label: 'While work runs', usual: 'In Progress' },
  { transition: LinearTransition.Waiting, label: 'While it waits', usual: NO_CHANGE },
  { transition: LinearTransition.Review, label: 'When the PR opens', usual: 'In Review' },
  { transition: LinearTransition.Landed, label: 'When it lands', usual: 'In Review' },
  { transition: LinearTransition.Failed, label: 'When a run fails', usual: 'Todo' },
  { transition: LinearTransition.Cancelled, label: "When it's cancelled", usual: 'Todo' },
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

/** Where the table's values come from, in one line, or that the read the builder just asked for failed. */
function readWords(read: LinearConventionRead | null, confirmed: boolean, failed: boolean): string {
  if (failed) return "Couldn't read the docs just now, so nothing changed. Try again in a moment.";
  if (read?.kind === LinearConventionReadKind.Found)
    return confirmed
      ? `Last read from ${read.source}.`
      : `Read from ${read.source}. Not used until you confirm it.`;
  return "Gray names are 10db's defaults. Type over one to use your own.";
}

const HELP =
  "For a default, 10db picks your team's closest status, whatever it is called. A name you type must match a status in Linear, or the issue stays where it is. Read From Docs looks for rules in this project's docs.";

/**
 * Settings › This Project › Linear › Issue Status: the status and label a linked issue gets at each moment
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
  const [pressed, setPressed] = useState(false);
  const { mutate } = reader;
  // The first visit with Linear on and nothing read or set reads the docs once. The builder didn't ask for that
  // read, so its failure is not told: the defaults stand and Read From Docs is there.
  useEffect(() => {
    if (asked.current || !on || read !== null || convention !== undefined) return;
    asked.current = true;
    mutate();
  }, [on, read, convention, mutate]);

  const found = read?.kind === LinearConventionReadKind.Found ? read.convention : undefined;
  const shown = convention ?? found ?? {};
  return (
    <SettingsCard
      title="Issue Status"
      description={readWords(read, convention !== undefined, pressed && reader.isError)}
      help={
        read?.kind === LinearConventionReadKind.None
          ? `${HELP} The last look found none: ${read.why}`
          : HELP
      }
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
              setPressed(true);
              reader.mutate();
            }}
          >
            Read From Docs
          </Button>
        </Group>
      }
    >
      <StackingTable minWidth={420}>
        <Table aria-label="Issue Status" verticalSpacing="sm" horizontalSpacing="md">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Moment</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Label</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {ROWS.map(({ transition, label, usual }) => (
              <Table.Tr key={transition}>
                <Table.Td data-lead w={1} style={{ whiteSpace: 'nowrap' }}>
                  <Text size="sm">{label}</Text>
                </Table.Td>
                {(['state', 'label'] as const).map((part) => (
                  <Table.Td key={part} data-label={part === 'state' ? 'Status' : 'Label'}>
                    <TextInput
                      size="sm"
                      aria-label={`${label} ${part === 'state' ? 'Status' : 'Label'}`}
                      placeholder={
                        part === 'label'
                          ? 'None'
                          : // A label alone leaves the status where it is.
                            (shown[transition]?.label ?? null) === null
                            ? usual
                            : NO_CHANGE
                      }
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
      </StackingTable>
    </SettingsCard>
  );
}
