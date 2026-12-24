import {
  KnowledgeScope,
  WorkStage,
  type AreaDef,
  type KindDto,
  type KnowledgeTags,
  type ProjectId,
} from '@10db/contracts';
import { Badge, Group, Stack, Text } from '@mantine/core';
import { useKinds } from '../../daemon/kind-queries';
import { useProjectParts } from '../../daemon/knowledge-queries';
import { SCOPE_ALL_PROJECTS, SCOPE_THIS_PROJECT } from './knowledge-labels';
import { placesOf } from './knowledge-places';

interface Applying {
  readonly scope: KnowledgeScope;
  readonly area: string | null;
  readonly tags: KnowledgeTags;
}

export const STAGE_LABELS: Readonly<Record<WorkStage, string>> = {
  [WorkStage.Planning]: 'Planning',
  [WorkStage.Building]: 'Building',
  [WorkStage.Reviewing]: 'Reviewing',
};

/** A kind's label; one that was deleted since reads as its key. */
export const kindLabel = (key: string, kinds: readonly KindDto[]): string =>
  kinds.find((k) => k.key === key)?.label ?? key;

/** "a", "a or b", "a, b or c". */
export function orList(words: readonly string[]): string {
  const last = words.at(-1) ?? '';
  return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} or ${last}`;
}

/** The work a record is for: "UI work, when reviewing"; empty for any. */
function workText(tags: KnowledgeTags, kinds: readonly KindDto[]): string {
  return [
    ...(tags.kinds.length > 0
      ? [`${orList(tags.kinds.map((k) => kindLabel(k, kinds)))} work`]
      : []),
    ...(tags.stages.length > 0
      ? [`when ${orList(tags.stages.map((s) => STAGE_LABELS[s].toLowerCase()))}`]
      : []),
  ].join(', ');
}

/** The most parts a row names before it counts the rest. */
const PARTS_SHOWN = 2;

/** Where and for what a record applies, in a row or a drawer. */
export function AppliesTo({
  record,
  projectId,
  areas,
  all = false,
}: {
  readonly record: Applying;
  readonly projectId: ProjectId;
  readonly areas: readonly AreaDef[];
  /** Names every part, for a drawer with the room. */
  readonly all?: boolean;
}) {
  const parts = useProjectParts(projectId).data?.parts ?? [];
  const kinds = useKinds().data ?? [];
  const places = placesOf(record, parts, areas);
  const shown = all ? places : places.slice(0, PARTS_SHOWN);
  const work = workText(record.tags, kinds);
  return (
    <Stack gap={4}>
      {places.length === 0 ? (
        <Text size="sm">
          {record.scope === KnowledgeScope.You ? SCOPE_ALL_PROJECTS : SCOPE_THIS_PROJECT}
        </Text>
      ) : (
        <Group gap={4} title={record.tags.parts.join('\n') || undefined}>
          {shown.map(({ id, name }) => (
            <Badge key={id} variant="default" tt="none" fw={500}>
              {name}
            </Badge>
          ))}
          {places.length > shown.length ? (
            <Text size="xs" c="dimmed">
              +{places.length - shown.length}
            </Text>
          ) : null}
        </Group>
      )}
      {work === '' ? null : (
        <Text size="xs" c="dimmed">
          {work}
        </Text>
      )}
    </Stack>
  );
}
