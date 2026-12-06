import {
  Effort,
  type CriterionMark,
  type KindDto,
  type ProjectId,
  type Rigor,
  type TaskKind,
} from '@10db/contracts';
import {
  Badge,
  Group,
  List,
  MultiSelect,
  Select,
  Text,
  Tooltip,
  type SelectProps,
} from '@mantine/core';
import { criterionMarkLabel } from './criterion-mark-label';
import { useKinds } from '../../daemon/kind-queries';
import { useProjects } from '../../daemon/queries';
import { projectDefaultLabel, rigorOptions } from './rigor-options';
import { kindBadge } from './sizing-source';

/** The value for "follow the project's rigor": Select cannot hold null as an option. */
const FOLLOW = '';

export interface RigorSelectProps extends Omit<SelectProps, 'data' | 'value' | 'onChange'> {
  readonly value: Rigor | null;
  /** The task's project, whose default rigor the follow option names. */
  readonly projectId: ProjectId;
  /** The keys of the task's kinds, whose minimums disable the weaker rigors. */
  readonly kindKeys: readonly string[];
  readonly onChange: (rigor: Rigor | null) => void;
}

/** Picks a task's rigor, or the project's; a rigor below the task's kinds' floor is off and names the kind. */
export function RigorSelect({ value, projectId, kindKeys, onChange, ...props }: RigorSelectProps) {
  const kinds = useKinds().data ?? [];
  const projectDefault = useProjects().data?.find((p) => p.id === projectId)?.defaultRigor;
  const options = rigorOptions(kinds, kindKeys);
  return (
    <Select
      {...props}
      allowDeselect={false}
      data={[
        {
          value: FOLLOW,
          label:
            projectDefault === undefined
              ? 'Project Default'
              : projectDefaultLabel(kinds, kindKeys, projectDefault),
        },
        ...options.map((o) => ({ value: o.value, label: o.label, disabled: o.disabled })),
      ]}
      value={value ?? FOLLOW}
      onChange={(v) => {
        onChange(options.find((o) => o.value === v)?.value ?? null);
      }}
    />
  );
}

export interface KindsSelectProps {
  readonly value: readonly TaskKind[];
  readonly onChange: (kinds: TaskKind[]) => void;
  readonly label?: string;
  readonly description?: string;
  readonly 'aria-label'?: string;
  readonly size?: 'sm' | 'md';
}

/** Picks a task's kinds; a kind the builder adds is pinned to them, and one an agent gave stays its own. */
export function KindsSelect({ value, onChange, ...props }: KindsSelectProps) {
  const kinds = useKinds().data ?? [];
  return (
    <MultiSelect
      {...props}
      placeholder={value.length === 0 ? 'None' : undefined}
      data={kinds.map((k: KindDto) => ({ value: k.key, label: k.label }))}
      value={value.map((k) => k.key)}
      onChange={(keys) => {
        onChange(keys.map((key) => value.find((k) => k.key === key) ?? { key, source: 'builder' }));
      }}
    />
  );
}

/** Who gave each of the task's kinds, in the words the card's badges use ("Docs · judged"); nothing for none. */
export function KindSources({ value }: { readonly value: readonly TaskKind[] }) {
  const kinds = useKinds().data ?? [];
  if (value.length === 0) return null;
  return (
    <Text size="xs" c="dimmed" data-testid="kind-sources">
      {value
        .map(
          (k) =>
            kindBadge(kinds.find((kind) => kind.key === k.key)?.label ?? k.key, k.source).label,
        )
        .join(', ')}
    </Text>
  );
}

/** Who checks each acceptance criterion and when; the mark's reason is the label's tooltip. Advice, never a block. */
export function CriterionMarks({ marks }: { readonly marks: readonly CriterionMark[] }) {
  if (marks.length === 0) return null;
  return (
    <List size="xs" spacing={4} listStyleType="none" aria-label="Who checks each criterion">
      {marks.map((mark) => (
        <List.Item key={mark.criterion}>
          <Group gap="xs" wrap="nowrap" align="flex-start">
            <Text size="xs" c="dimmed" style={{ flex: 1 }}>
              {mark.criterion}
            </Text>
            <Tooltip label={mark.why} withArrow multiline maw={280}>
              <Badge variant="light" color="gray" size="sm" tt="none" style={{ flexShrink: 0 }}>
                {criterionMarkLabel(mark)}
              </Badge>
            </Tooltip>
          </Group>
        </List.Item>
      ))}
    </List>
  );
}

export interface EffortPinSelectProps extends Omit<SelectProps, 'data' | 'value' | 'onChange'> {
  readonly value: Effort | null;
  readonly onChange: (effort: Effort | null) => void;
}

const EFFORTS: readonly Effort[] = Object.values(Effort);

/** Picks the effort every step of the task runs at, or leaves it to the playbook. */
export function EffortPinSelect({ value, onChange, ...props }: EffortPinSelectProps) {
  return (
    <Select
      {...props}
      allowDeselect={false}
      data={[
        { value: FOLLOW, label: 'Automatic' },
        ...EFFORTS.map((e) => ({ value: e, label: e })),
      ]}
      value={value ?? FOLLOW}
      onChange={(v) => {
        onChange(EFFORTS.find((e) => e === v) ?? null);
      }}
    />
  );
}
