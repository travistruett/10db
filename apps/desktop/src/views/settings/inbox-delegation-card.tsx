import {
  ANSWERED_BY_AGENTS_DAYS,
  DELEGATION_HOURS,
  DelegableCard,
  type DelegationHours,
  type InboxDelegation,
  type ProjectId,
} from '@10db/contracts';
import { Checkbox, Group, Select, Stack, Switch, Text } from '@mantine/core';
import { useState } from 'react';
import { useInboxDelegation, useProjects, useSetInboxDelegation } from '../../daemon/queries';
import { HelpText } from './help-hint';
import { SettingRow, SettingsCard } from './setting-row';

const LABEL = 'Let an Agent Answer for You';
const EVERY_PROJECT = 'all';
const UNTIL_OFF = 'off';

/** Each kind the builder can hand over, and what an agent's answer to it does that can't be taken back. */
const KINDS: readonly { kind: DelegableCard; label: string; cantUndo: string }[] = [
  {
    kind: DelegableCard.Acceptance,
    label: 'Acceptance',
    cantUndo: 'Looks Done accepts a criterion without proof; Not Needed drops it from the task.',
  },
  {
    kind: DelegableCard.ReadPermission,
    label: 'Read Access',
    cantUndo:
      'Allow for Project opens the folder to every later session. Judged reads and the checkout’s secret stay yours.',
  },
  {
    kind: DelegableCard.Plan,
    label: 'Plans',
    cantUndo: 'Approve starts the build on a plan you asked to see first.',
  },
  {
    kind: DelegableCard.Checks,
    label: 'Checks and Looks',
    cantUndo:
      'Approve and Looks Right pass work you asked to look at, and it can ship. A held merge stays yours.',
  },
  {
    kind: DelegableCard.AllowOnce,
    label: 'Allow a Command Once',
    cantUndo:
      'The command or edit runs, and what it changes isn’t put back. A call at a limit, or outside the sandbox, stays yours.',
  },
];

/** How many cards of a kind agents answered lately; nothing when none. */
function AnsweredByAgents({ count }: { readonly count: number }) {
  if (count === 0) return null;
  return (
    <>
      <br />
      Agents answered {count} of these in the last {ANSWERED_BY_AGENTS_DAYS} days.
    </>
  );
}

interface Draft {
  readonly kinds: readonly DelegableCard[];
  readonly projectId: ProjectId | null;
  readonly hours: DelegationHours | null;
}

const DEFAULT_DRAFT: Draft = { kinds: [], projectId: null, hours: 4 };

function draftOf(on: InboxDelegation): Draft {
  const hours =
    on.until === null
      ? null
      : (DELEGATION_HOURS.find(
          (h) => h * 3_600_000 === Date.parse(on.until ?? '') - Date.parse(on.since),
        ) ?? 4);
  // A stored kind with no box here is left out, so the last one shown can't be unticked while on.
  const kinds = on.kinds.filter((kind) => KINDS.some((offered) => offered.kind === kind));
  return { kinds, projectId: on.projectId, hours };
}

/**
 * Settings › Lane Permissions: the card kinds a coordinating agent may answer for the builder while they are away,
 * where, and for how long. Each answer is recorded as the agent's on the builder's behalf and shows in Activity.
 */
export function InboxDelegationCard() {
  const status = useInboxDelegation();
  const projects = useProjects();
  const set = useSetInboxDelegation();
  const stored = status.data?.delegation ?? null;
  // With no kind left to show it reads as Off, so turning it on writes what the form holds.
  const current = stored !== null && draftOf(stored).kinds.length > 0 ? stored : null;
  const [edited, setEdited] = useState<Draft | null>(null);
  const draft = edited ?? (current === null ? DEFAULT_DRAFT : draftOf(current));
  const on = current !== null;

  const apply = (next: Draft) => {
    setEdited(next);
    if (on && next.kinds.length > 0)
      set.mutate({
        delegation: { kinds: [...next.kinds], projectId: next.projectId, hours: next.hours },
      });
  };

  return (
    <SettingsCard>
      <SettingRow
        label={LABEL}
        description={
          current === null
            ? 'Off: a coordinating agent is refused these cards, and they wait for you.'
            : current.until === null
              ? 'On until you turn it off. Each answer shows in Activity.'
              : `On until ${new Date(current.until).toLocaleString()}. Each answer shows in Activity.`
        }
        help={
          <Stack gap={6}>
            <HelpText>
              While this is on, an agent you are working with can answer the kinds you pick. Each
              answer is recorded as the agent's, on your behalf.
            </HelpText>
            <HelpText>
              Every other answer that approves something, opens this Mac or loosens a limit stays
              yours.
            </HelpText>
          </Stack>
        }
      >
        <Group justify="flex-end">
          <Switch
            aria-label={LABEL}
            checked={on}
            disabled={status.data === undefined || (!on && draft.kinds.length === 0)}
            onChange={(e) => {
              set.mutate({
                delegation: e.currentTarget.checked
                  ? { kinds: [...draft.kinds], projectId: draft.projectId, hours: draft.hours }
                  : null,
              });
            }}
          />
        </Group>
      </SettingRow>
      <Stack gap="sm" px="md" py="sm">
        {KINDS.map(({ kind, label, cantUndo }) => (
          <Checkbox
            key={kind}
            label={label}
            description={
              <>
                {cantUndo}
                <AnsweredByAgents count={status.data?.answeredByAgents[kind] ?? 0} />
              </>
            }
            checked={draft.kinds.includes(kind)}
            // While on, at least one kind stays: turning the last one off is the switch's job.
            disabled={on && draft.kinds.length === 1 && draft.kinds.includes(kind)}
            onChange={(e) => {
              const checked = e.currentTarget.checked;
              apply({
                ...draft,
                kinds: checked ? [...draft.kinds, kind] : draft.kinds.filter((k) => k !== kind),
              });
            }}
          />
        ))}
        <Group grow>
          <Select
            label="Projects"
            allowDeselect={false}
            value={draft.projectId ?? EVERY_PROJECT}
            data={[
              { value: EVERY_PROJECT, label: 'Every project' },
              ...(projects.data ?? []).map((p) => ({ value: p.id, label: p.name })),
            ]}
            onChange={(value) => {
              const project = (projects.data ?? []).find((p) => p.id === value);
              apply({ ...draft, projectId: project?.id ?? null });
            }}
          />
          <Select
            label="For"
            allowDeselect={false}
            value={draft.hours === null ? UNTIL_OFF : String(draft.hours)}
            data={[
              ...DELEGATION_HOURS.map((h) => ({
                value: String(h),
                label: h === 1 ? '1 hour' : `${String(h)} hours`,
              })),
              { value: UNTIL_OFF, label: 'Until I turn it off' },
            ]}
            onChange={(value) => {
              const hours = DELEGATION_HOURS.find((h) => String(h) === value) ?? null;
              apply({ ...draft, hours });
            }}
          />
        </Group>
        {set.error === null ? null : (
          <Text size="sm" c="red">
            {set.error.message}
          </Text>
        )}
      </Stack>
    </SettingsCard>
  );
}
