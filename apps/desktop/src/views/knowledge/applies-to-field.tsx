import {
  areaLabel,
  KnowledgeScope,
  NO_TAGS,
  partsRelate,
  tidyTags,
  WorkStage,
  type KnowledgeTags,
  type KnowledgeTarget,
  type ProjectViewDto,
  orList,
} from '@10db/contracts';
import {
  Button,
  Chip,
  Group,
  Input,
  Paper,
  Stack,
  Text,
  TreeSelect,
  type TreeNodeData,
} from '@mantine/core';
import { useMemo, useState } from 'react';
import { useKinds } from '../../daemon/kind-queries';
import { useProjectParts } from '../../daemon/knowledge-queries';
import { kindLabel, STAGE_LABELS, stagesText } from './applies-to';
import { SCOPE_ALL_PROJECTS } from './knowledge-labels';
import { changesIn, isHeading, partFinder, partNames, partNodes } from './knowledge-places';
import { SuggestedTags } from './suggested-tags';
import { useBelowParts } from './use-below-parts';

export interface Applies {
  readonly target: KnowledgeTarget;
  readonly tags: KnowledgeTags;
}

const EVERY_PROJECT = '/you';
const WHOLE_PROJECT = '/project';
const AREA_PREFIX = '/area:';

/** Every other node stands alone: a record is for all of a place, or for some parts of the project. */
const isPart = (value: string): boolean => !value.startsWith('/');

/** The nodes ticked for a stored record. */
function pickedFor({ target, tags }: Applies): string[] {
  switch (target.scope) {
    case KnowledgeScope.You:
      return [EVERY_PROJECT];
    case KnowledgeScope.Area:
      return [`${AREA_PREFIX}${target.area}`];
    case KnowledgeScope.Project:
      return tags.parts.length === 0 ? [WHOLE_PROJECT] : [...tags.parts];
  }
}

/**
 * What is ticked after a click that made `next` of `picked`. The last click wins: a place that stands alone
 * replaces everything, and a part replaces the parts that hold it or are in it, so ticking a deeper part
 * narrows and ticking its holder widens. With nothing ticked it is the whole project.
 */
function afterPick(picked: readonly string[], next: readonly string[]): string[] {
  const added = next.find((v) => !picked.includes(v));
  const ticked =
    added === undefined
      ? [...next]
      : isPart(added)
        ? [...next.filter((v) => isPart(v) && !partsRelate(v, added)), added]
        : [added];
  return ticked.length === 0 ? [WHOLE_PROJECT] : ticked;
}

function targetFor(picked: readonly string[], project: ProjectViewDto): KnowledgeTarget {
  if (picked.includes(EVERY_PROJECT)) return { scope: KnowledgeScope.You };
  const area = picked.find((value) => value.startsWith(AREA_PREFIX));
  return area === undefined
    ? { scope: KnowledgeScope.Project, projectId: project.id }
    : { scope: KnowledgeScope.Area, projectId: project.id, area: area.slice(AREA_PREFIX.length) };
}

/** Some of a few choices, or any of them: "Any" is ticked while none is, and unticks them. */
function AnyOf<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  readonly label: string;
  readonly choices: readonly { readonly value: T; readonly label: string }[];
  readonly value: readonly T[];
  readonly onChange: (next: T[]) => void;
}) {
  return (
    <Input.Wrapper label={label} labelElement="div">
      <Group gap={6} mt={4} role="group" aria-label={label}>
        <Chip
          size="xs"
          checked={value.length === 0}
          onChange={() => {
            onChange([]);
          }}
        >
          Any
        </Chip>
        {choices.map((choice) => (
          <Chip
            key={choice.value}
            size="xs"
            checked={value.includes(choice.value)}
            onChange={(on) => {
              onChange(
                on ? [...value, choice.value] : value.filter((held) => held !== choice.value),
              );
            }}
          >
            {choice.label}
          </Chip>
        ))}
      </Group>
    </Input.Wrapper>
  );
}

/**
 * Where a record applies, as a tree of the project the builder ticks. Below it the kinds of work and the
 * stage narrow it further, and a line says in words who will get it. `verb` is what agents do with it.
 * `about` is what the record says, to suggest tags from. A record in place (`scopeFixed`) keeps its scope, so one of
 * every project has no tree to tick.
 */
export function AppliesToField({
  project,
  value,
  onChange,
  verb = 'get this',
  about = '',
  scopeFixed = false,
}: {
  readonly project: ProjectViewDto;
  readonly value: Applies;
  readonly onChange: (next: Applies) => void;
  readonly verb?: string;
  readonly about?: string;
  readonly scopeFixed?: boolean;
}) {
  const tree = useProjectParts(project.id);
  const kinds = useKinds().data ?? [];
  const [staged, setStaged] = useState(value.tags.stages.length > 0);
  const [query, setQuery] = useState('');
  const { below, open } = useBelowParts(project, query);
  const finds = useMemo(() => partFinder(project.repoPath), [project.repoPath]);
  const parts = tree.data?.parts ?? [];
  const { target, tags } = value;
  const picked = pickedFor(value);

  const change = (patch: Partial<KnowledgeTags>): void => {
    onChange({ target, tags: tidyTags({ ...tags, ...patch }) });
  };
  const pick = (next: string[]): void => {
    if (next.some(isHeading)) return;
    const ticked = afterPick(picked, next);
    onChange({
      target: targetFor(ticked, project),
      tags: tidyTags({ ...tags, parts: ticked.filter(isPart) }),
    });
  };

  const data: TreeNodeData[] = [
    ...(scopeFixed ? [] : [{ value: EVERY_PROJECT, label: SCOPE_ALL_PROJECTS }]),
    // An area is offered only to the record that has it, so that opening the record never moves it.
    ...picked
      .filter((v) => v.startsWith(AREA_PREFIX))
      .map((v) => ({
        value: v,
        label: areaLabel(v.slice(AREA_PREFIX.length), project.areas),
      })),
    {
      value: WHOLE_PROJECT,
      label: project.name,
      children: partNodes(parts, below, picked.filter(isPart)),
    },
  ];

  const heldKinds = tags.kinds.filter((key) => !kinds.some((k) => k.key === key));
  return (
    <Stack gap="sm">
      {scopeFixed && target.scope === KnowledgeScope.You ? null : (
        <TreeSelect
          label="Where It Applies"
          description="A folder takes in everything under it. Type a name or paste a path to find a file."
          mode="checkbox"
          checkStrictly
          searchable
          filter={finds}
          onSearchChange={setQuery}
          onExpandedChange={open}
          nothingFoundMessage="Nothing by that name"
          clearable={!picked.includes(WHOLE_PROJECT)}
          clearButtonProps={{ 'aria-label': 'Clear where it applies' }}
          defaultExpandedValues={[WHOLE_PROJECT]}
          expandOnClick={false}
          maxDropdownHeight={320}
          loading={tree.isPending}
          data={data}
          value={picked}
          onChange={pick}
          error={tree.isError ? `Couldn’t read the parts of ${project.name}` : undefined}
        />
      )}
      <AnyOf
        label="For What Kind of Work"
        choices={[
          ...kinds.map((k) => ({ value: k.key, label: k.label })),
          ...heldKinds.map((key) => ({ value: key, label: key })),
        ]}
        value={tags.kinds}
        onChange={(next) => {
          change({ kinds: next });
        }}
      />
      {staged ? (
        <AnyOf
          label="At What Stage"
          choices={Object.values(WorkStage).map((s) => ({ value: s, label: STAGE_LABELS[s] }))}
          value={tags.stages}
          onChange={(next) => {
            change({ stages: next });
          }}
        />
      ) : (
        <Button
          size="compact-xs"
          variant="subtle"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setStaged(true);
          }}
        >
          Only at One Stage…
        </Button>
      )}
      <SuggestedTags
        projectId={project.id}
        about={about}
        held={tags}
        parts={target.scope === KnowledgeScope.Project ? parts : null}
        onPart={(path) => {
          pick([...picked, path]);
        }}
        onKind={(key) => {
          change({ kinds: [...tags.kinds, key] });
        }}
        onStage={(stage) => {
          setStaged(true);
          change({ stages: [...tags.stages, stage] });
        }}
      />
      <Paper bg="var(--mantine-color-default)" px="sm" py="xs">
        <Text size="sm">
          Agents {verb} for{' '}
          <b>
            {tags.kinds.length === 0 ? 'any' : orList(tags.kinds.map((k) => kindLabel(k, kinds)))}
          </b>{' '}
          work in{' '}
          <b>
            {target.scope === KnowledgeScope.You
              ? 'every project'
              : target.scope === KnowledgeScope.Area
                ? areaLabel(target.area, project.areas)
                : tags.parts.length === 0
                  ? `all of ${project.name}`
                  : orList(partNames(tags.parts, parts))}
          </b>
          {tags.stages.length === 0 ? '.' : `, ${stagesText(tags.stages)}.`}
        </Text>
        {tree.data !== undefined && tree.data.recentChanges > 0 && tags.parts.length > 0 ? (
          <Text size="xs" c="dimmed">
            {changesIn(tags.parts, tree.data)} of the last {tree.data.recentChanges} changes were
            there.
          </Text>
        ) : null}
      </Paper>
    </Stack>
  );
}

/** What a record written on the All Projects page starts as. */
export const EVERY_PROJECT_APPLIES: Applies = {
  target: { scope: KnowledgeScope.You },
  tags: NO_TAGS,
};

/** What a new record starts as: the whole project, or the part the builder is looking at. */
export const newApplies = (project: ProjectViewDto, part: string | null = null): Applies => ({
  target: { scope: KnowledgeScope.Project, projectId: project.id },
  tags: part === null ? NO_TAGS : { ...NO_TAGS, parts: [part] },
});
