import {
  KnowledgeScope,
  KnowledgeState,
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
import { partNames, placesOf } from './knowledge-places';

interface Applying {
  readonly scope: KnowledgeScope;
  readonly area: string | null;
  readonly tags: KnowledgeTags;
  readonly state?: KnowledgeState;
}

export const STAGE_LABELS: Readonly<Record<WorkStage, string>> = {
  [WorkStage.Planning]: 'Planning',
  [WorkStage.Building]: 'Building',
  [WorkStage.Reviewing]: 'Reviewing',
  [WorkStage.OutsideTasks]: 'Outside Tasks',
};

/** A kind's label; one that was deleted since reads as its key. */
export const kindLabel = (key: string, kinds: readonly KindDto[]): string =>
  kinds.find((k) => k.key === key)?.label ?? key;

/** "a", "a or b", "a, b or c". */
export function orList(words: readonly string[]): string {
  const last = words.at(-1) ?? '';
  return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} or ${last}`;
}

/** "when planning or reviewing", "outside tasks", "when planning or outside tasks"; the last stage is outside them. */
export function stagesText(stages: readonly WorkStage[]): string {
  const words = orList(stages.map((s) => STAGE_LABELS[s].toLowerCase()));
  return stages[0] === WorkStage.OutsideTasks ? words : `when ${words}`;
}

/** The work a record is for: "UI work, when reviewing"; empty for any. */
function workText(tags: KnowledgeTags, kinds: readonly KindDto[]): string {
  return [
    ...(tags.kinds.length > 0
      ? [`${orList(tags.kinds.map((k) => kindLabel(k, kinds)))} work`]
      : []),
    ...(tags.stages.length > 0 ? [stagesText(tags.stages)] : []),
  ].join(', ');
}

/** Every tag as a badge on one line, or how far a record with none reaches. */
export function TagBadges({
  scope,
  tags,
  projectId,
}: {
  readonly scope: KnowledgeScope;
  readonly tags: KnowledgeTags;
  readonly projectId: ProjectId;
}) {
  const parts = useProjectParts(projectId).data?.parts ?? [];
  const kinds = useKinds().data ?? [];
  const names = [
    ...partNames(tags.parts, parts),
    ...tags.kinds.map((key) => `${kindLabel(key, kinds)} Work`),
    ...tags.stages.map((stage) => STAGE_LABELS[stage]),
  ];
  if (names.length === 0)
    return (
      <Text size="xs" c="dimmed">
        {scope === KnowledgeScope.You ? SCOPE_ALL_PROJECTS : SCOPE_THIS_PROJECT}
      </Text>
    );
  return (
    <Group gap={4} title={tags.parts.join('\n') || undefined}>
      {names.map((name) => (
        <Badge key={name} variant="light" tt="none" fw={500}>
          {name}
        </Badge>
      ))}
    </Group>
  );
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
  const gone =
    record.scope === KnowledgeScope.Area && !areas.some(({ name }) => name === record.area);
  // A proposal whose area is gone is accepted at the project, so it doesn't name that area as where it applies.
  const landsElsewhere = gone && record.state === KnowledgeState.Proposed;
  const shownAt = landsElsewhere
    ? { ...record, scope: KnowledgeScope.Project, area: null }
    : record;
  const places = placesOf(shownAt, parts, areas);
  const shown = all ? places : places.slice(0, PARTS_SHOWN);
  const work = workText(record.tags, kinds);
  return (
    <Stack gap={4}>
      {places.length === 0 ? (
        <Text size="sm">
          {shownAt.scope === KnowledgeScope.You ? SCOPE_ALL_PROJECTS : SCOPE_THIS_PROJECT}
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
      {gone ? (
        <Text size="xs" c="dimmed">
          {landsElsewhere ? 'its area is gone' : 'gone'}
        </Text>
      ) : null}
      {work === '' ? null : (
        <Text size="xs" c="dimmed">
          {work}
        </Text>
      )}
    </Stack>
  );
}
