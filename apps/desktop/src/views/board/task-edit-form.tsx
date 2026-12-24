import type { AccountId, AreaDef, BatchDto, TaskDto, WorkstreamState } from '@10db/contracts';
import { Badge, Group, MultiSelect, Stack, Text, Textarea } from '@mantine/core';
import { useEffect, useRef } from 'react';
import { usePatchTask } from '../../daemon/queries';
import { ModelSettingSelect } from '../settings/model-setting-select';
import { boardAreaLabel } from './area-label';
import { LandingField } from './landing-field';
import { landingLine } from './landing-draft';
import { placementOpen } from './placement';
import { PlacementBadge } from './placement-badge';
import { PlacementChoice } from './placement-choice';
import { rigorSourceLine } from './sizing-source';
import type { TaskDraft, TaskEditScope } from './task-draft';
import { EffortPinSelect, KindSources, KindsSelect, RigorSelect } from './task-fields';
import { TitleField, WhyField } from './task-words-fields';

/** The task's fields, in the drawer's body while the builder edits it. Save is on the drawer's own foot. */
export function TaskEditForm({
  task,
  draft,
  startsAtCriteria,
  scope,
  onChange,
  landingError,
  latest,
  batch,
  accountId,
  projectAreas = [],
  pullRequestBase,
  placementEditable,
}: {
  readonly task: TaskDto;
  readonly draft: TaskDraft;
  /** It was opened to write the acceptance criteria: the focus starts there. */
  readonly startsAtCriteria: boolean;
  readonly scope: TaskEditScope;
  readonly onChange: (change: Partial<TaskDraft>) => void;
  readonly landingError: string | null;
  /** The state of the task's latest run, which closes where the task runs once it is under way. */
  readonly latest: WorkstreamState | undefined;
  readonly batch: BatchDto | undefined;
  readonly accountId: AccountId | undefined;
  readonly projectAreas: readonly AreaDef[] | undefined;
  readonly pullRequestBase: string | undefined;
  readonly placementEditable: boolean;
}) {
  // The placement is saved on its own the moment it is chosen, so its refusal stays beside it.
  const placement = usePatchTask();
  const criteria = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (startsAtCriteria) criteria.current?.focus();
  }, [startsAtCriteria]);
  const placementIsOpen = placementOpen(task, latest);
  const kinds = [...(draft.kinds ?? task.kinds)];
  return (
    <Stack gap="lg">
      <TitleField
        value={draft.title}
        onChange={(title) => {
          onChange({ title });
        }}
      />
      <WhyField
        value={draft.why}
        onChange={(why) => {
          onChange({ why });
        }}
      />
      {scope.areas ? (
        <MultiSelect
          label="Areas"
          description="Fixed once the task starts."
          // The task's own areas are listed too: one the project has no area for still has a label.
          data={[...new Set([...projectAreas.map((area) => area.name), ...task.areas])].map(
            (name) => ({ value: name, label: boardAreaLabel(name, projectAreas) }),
          )}
          value={[...draft.areas]}
          onChange={(areas) => {
            onChange({ areas });
          }}
        />
      ) : task.areas.length > 0 ? (
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Areas
          </Text>
          <Group gap={6}>
            {task.areas.map((area) => (
              <Badge key={area} size="sm" variant="light" color="gray" tt="none" fw={500}>
                {boardAreaLabel(area, projectAreas)}
              </Badge>
            ))}
          </Group>
        </Stack>
      ) : null}
      <Textarea
        label="Description"
        autosize
        minRows={2}
        maxRows={12}
        value={draft.description}
        onChange={(e) => {
          onChange({ description: e.currentTarget.value });
        }}
      />
      <Textarea
        label="Acceptance Criteria"
        description="One per line. A reviewer checks each."
        ref={criteria}
        autosize
        minRows={2}
        maxRows={16}
        value={draft.criteria}
        onChange={(e) => {
          onChange({ criteria: e.currentTarget.value });
        }}
      />
      <KindsSelect
        label="Kinds"
        description="What the work touches."
        value={kinds}
        onChange={(next) => {
          onChange({ kinds: next });
        }}
      />
      <KindSources value={kinds} />
      <RigorSelect
        label="Rigor"
        description={`How much process the task gets. ${rigorSourceLine(task)}.`}
        value={draft.rigor === undefined ? task.rigor : draft.rigor}
        projectId={task.projectId}
        kindKeys={kinds.map((k) => k.key)}
        onChange={(rigor) => {
          onChange({ rigor });
        }}
      />
      {accountId === undefined ? null : (
        <ModelSettingSelect
          label="Model"
          description="Overrides the playbook for this task."
          accountIds={[accountId]}
          value={draft.modelSetting}
          noneLabel="No override"
          unofferedWarning="This project's account does not offer this model, so the task will not start on it. Choose another model, or No override."
          onChange={(modelSetting) => {
            onChange({ modelSetting });
          }}
        />
      )}
      <EffortPinSelect
        label="Effort"
        description="For every step. Automatic follows the playbook."
        value={draft.effortPin}
        onChange={(effortPin) => {
          onChange({ effortPin });
        }}
      />
      {pullRequestBase === undefined ? null : scope.landing ? (
        <LandingField
          baseBranch={pullRequestBase}
          value={draft.landing}
          error={landingError}
          onChange={(landing) => {
            onChange({ landing });
          }}
        />
      ) : (
        <Stack gap={2}>
          <Text size="sm" fw={500}>
            Where It Lands
          </Text>
          <Text size="sm">{landingLine(task, batch, pullRequestBase)}</Text>
        </Stack>
      )}
      {placementIsOpen ? <PlacementBadge task={task} /> : null}
      {placementIsOpen && placementEditable ? (
        <Stack gap={4}>
          <PlacementChoice
            task={task}
            showReason={false}
            pending={placement.isPending}
            onChange={(workspaceMode) => {
              placement.mutate({ taskId: task.id, patch: { workspaceMode } });
            }}
          />
          {placement.error ? (
            <Text size="sm" c="red" role="alert">
              {placement.error.message}
            </Text>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
