import type { KnowledgeTags, ProjectId, ProjectPart, WorkStage } from '@10db/contracts';
import { Button, Group, Loader, Text } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useKinds } from '../../daemon/kind-queries';
import { useDraftTags } from '../../daemon/knowledge-queries';
import { kindLabel, STAGE_LABELS } from './applies-to';
import { partNames } from './knowledge-places';

function Add({ label, onAdd }: { readonly label: string; readonly onAdd: () => void }) {
  return (
    <Button
      size="compact-xs"
      variant="light"
      leftSection={<IconPlus size={12} />}
      aria-label={`Add ${label}`}
      onClick={onAdd}
    >
      {label}
    </Button>
  );
}

/**
 * Tags a model reads out of what a record says, as buttons that add them. Nothing is ticked for the builder, and with
 * nothing to add, or no answer, it draws nothing: the form works the same without it.
 */
export function SuggestedTags({
  projectId,
  about,
  held,
  parts,
  onPart,
  onKind,
  onStage,
}: {
  readonly projectId: ProjectId;
  /** What the record says; empty asks nothing. */
  readonly about: string;
  readonly held: KnowledgeTags;
  /** The project's parts, or null for a record that can name none. */
  readonly parts: readonly ProjectPart[] | null;
  readonly onPart: (path: string) => void;
  readonly onKind: (key: string) => void;
  readonly onStage: (stage: WorkStage) => void;
}) {
  const kinds = useKinds().data ?? [];
  const suggested = useDraftTags(projectId, about);
  if (suggested.isFetching)
    return (
      <Group gap={6}>
        <Loader size={12} />
        <Text size="xs" c="dimmed">
          Reading what it is about…
        </Text>
      </Group>
    );
  const tags = suggested.data?.suggestions[0]?.tags;
  if (tags === undefined) return null;
  const placed = parts === null ? [] : tags.parts;
  const names = partNames(placed, parts ?? []);
  const adds = [
    ...placed
      .map((path, i) => ({
        id: path,
        label: names[i] ?? path,
        add: () => {
          onPart(path);
        },
      }))
      .filter(({ id }) => !held.parts.includes(id)),
    ...tags.kinds
      .filter((key) => !held.kinds.includes(key))
      .map((key) => ({
        id: key,
        label: kindLabel(key, kinds),
        add: () => {
          onKind(key);
        },
      })),
    ...tags.stages
      .filter((stage) => !held.stages.includes(stage))
      .map((stage) => ({
        id: stage,
        label: STAGE_LABELS[stage],
        add: () => {
          onStage(stage);
        },
      })),
  ];
  if (adds.length === 0) return null;
  return (
    <Group gap={6} role="group" aria-label="Suggested">
      <Text size="xs" c="dimmed">
        Suggested
      </Text>
      {adds.map(({ id, label, add }) => (
        <Add key={id} label={label} onAdd={add} />
      ))}
    </Group>
  );
}
