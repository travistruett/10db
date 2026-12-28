import {
  QUESTION_CATEGORY_HINTS,
  QUESTION_TOPIC_MAX,
  QuestionCategory,
  type ProjectDto,
  type RoutingRuleDto,
  type RoutingRuleInput,
} from '@10db/contracts';
import {
  Alert,
  Button,
  Chip,
  Group,
  Modal,
  MultiSelect,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { useGoals } from '../../daemon/goal-queries';
import { usePeople, useSetRoutingRules } from '../../daemon/people';
import { useNamedReach, useTasks } from '../../daemon/queries';
import { useProjectIntegrations } from '../../daemon/sign-in-queries';
import { categoryWord, reachLabel } from '../inbox/route-line';
import { PersonModal } from './people/person-modal';
import { RouteScope, ruleInputs, type RouteRow } from './route-rows';
import { ModalActions } from '../../shell/modal-actions';

const Scope = {
  Project: 'The Whole Project',
  Goal: 'A goal',
  Task: 'A task',
  Area: 'An Area',
  Topic: 'A topic',
} as const;
type Scope = (typeof Scope)[keyof typeof Scope];

const FORM_SCOPE: Record<RouteScope, Scope> = {
  [RouteScope.Project]: Scope.Project,
  [RouteScope.Goal]: Scope.Goal,
  [RouteScope.Task]: Scope.Task,
  [RouteScope.Area]: Scope.Area,
  [RouteScope.Topic]: Scope.Topic,
};

/**
 * Adds a route, or with `route` edits that row: the scope, the kind of question (or a topic's words) and
 * who answers. Saving an edit replaces the row's rules with the form's.
 */
export function AddRouteModal({
  project,
  opened,
  rules,
  route,
  onClose,
}: {
  readonly project: ProjectDto;
  readonly opened: boolean;
  readonly rules: readonly RoutingRuleDto[];
  /** The row being edited; null adds a route. */
  readonly route: RouteRow | null;
  readonly onClose: () => void;
}) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={route === null ? 'Add Route' : 'Edit Route'}
      size="lg"
    >
      {/* A fresh form per opening and per row, so one route's choices never carry to the next. */}
      {opened ? (
        <RouteForm
          key={route?.key ?? 'new'}
          project={project}
          rules={rules}
          route={route}
          onClose={onClose}
        />
      ) : null}
    </Modal>
  );
}

function RouteForm({
  project,
  rules,
  route,
  onClose,
}: {
  readonly project: ProjectDto;
  readonly rules: readonly RoutingRuleDto[];
  readonly route: RouteRow | null;
  readonly onClose: () => void;
}) {
  const subjectIf = (scope: RouteScope): string | null =>
    route?.scope === scope ? route.subject : null;
  const people = usePeople();
  const slack = useProjectIntegrations(project.id).data?.slack;
  const goals = useGoals(project.id);
  // A task finished long ago is in no default list, so the edited one is asked for by name.
  const editedTasks = rules.flatMap((r) =>
    r.taskId !== null && route?.ruleIds.includes(r.id) === true ? [r.taskId] : [],
  );
  const tasks = useTasks(project.id, useNamedReach(project.id, editedTasks));
  const save = useSetRoutingRules(project.id);
  const [scope, setScope] = useState<Scope>(
    route === null ? Scope.Project : FORM_SCOPE[route.scope],
  );
  const [goalId, setGoalId] = useState<string | null>(subjectIf(RouteScope.Goal));
  const [taskId, setTaskId] = useState<string | null>(subjectIf(RouteScope.Task));
  const [area, setArea] = useState<string | null>(subjectIf(RouteScope.Area));
  const [categories, setCategories] = useState<string[]>([...(route?.categories ?? [])]);
  const [topic, setTopic] = useState(subjectIf(RouteScope.Topic) ?? '');
  const [personIds, setPersonIds] = useState<string[]>([...new Set(route?.personIds ?? [])]);
  const [addingPerson, setAddingPerson] = useState(false);
  // Who was listed when Add Person opened: the one added then is chosen.
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  const others = (people.data ?? []).filter((p) => !p.isBuilder);
  const added = known === null ? undefined : others.find((p) => !known.has(p.id));
  if (added !== undefined && !addingPerson) {
    setKnown(null);
    setPersonIds((ids) => [...ids, added.id]);
  }

  // The chosen goal or task as the rules name it: from its list, or from the edited route before the list has it.
  const chosenGoal =
    goals.data?.goals.find((g) => g.goal.id === goalId)?.goal.id ??
    rules.find((r) => r.goalId === goalId)?.goalId ??
    null;
  const chosenTask =
    tasks.data?.find((t) => t.id === taskId)?.id ??
    rules.find((r) => r.taskId === taskId)?.taskId ??
    null;

  const isTopic = scope === Scope.Topic;
  const scoped =
    scope === Scope.Goal
      ? chosenGoal !== null
      : scope === Scope.Task
        ? chosenTask !== null
        : scope === Scope.Area
          ? area !== null
          : true;
  const valid =
    personIds.length > 0 && scoped && (isTopic ? topic.trim() !== '' : categories.length > 0);

  const submit = (): void => {
    const chosen = (people.data ?? []).filter((p) => personIds.includes(p.id));
    if (chosen.length === 0) return;
    const scopeFields = {
      goalId: scope === Scope.Goal ? chosenGoal : null,
      taskId: scope === Scope.Task ? chosenTask : null,
      area: scope === Scope.Area ? area : null,
    };
    const added: RoutingRuleInput[] = chosen.flatMap((person): RoutingRuleInput[] =>
      isTopic
        ? [
            {
              category: null,
              topic: topic.trim(),
              goalId: null,
              taskId: null,
              area: null,
              personId: person.id,
            },
          ]
        : Object.values(QuestionCategory)
            .filter((c) => categories.includes(c))
            .map((category) => ({ category, topic: null, ...scopeFields, personId: person.id })),
    );
    const kept = route === null ? rules : rules.filter((r) => !route.ruleIds.includes(r.id));
    save.mutate({ rules: [...ruleInputs(kept), ...added] }, { onSuccess: onClose });
  };

  return (
    <Stack>
      <Select
        label="Scope"
        data={Object.values(Scope)}
        value={scope}
        allowDeselect={false}
        onChange={(value) => {
          setScope(Object.values(Scope).find((s) => s === value) ?? Scope.Project);
        }}
      />
      {scope === Scope.Goal ? (
        <Select
          label="Goal"
          data={(goals.data?.goals ?? []).map((g) => ({ value: g.goal.id, label: g.goal.title }))}
          value={goalId}
          onChange={setGoalId}
        />
      ) : null}
      {scope === Scope.Task ? (
        <Select
          label="Task"
          data={(tasks.data ?? []).map((t) => ({ value: t.id, label: t.title }))}
          value={taskId}
          onChange={setTaskId}
        />
      ) : null}
      {scope === Scope.Area ? (
        <Select
          label="Area"
          data={project.areas.map((a) => a.name)}
          value={area}
          onChange={setArea}
        />
      ) : null}
      {isTopic ? (
        <TextInput
          label="What It's About, in a Few Words"
          description="A topic route is project-wide."
          // A question's topic is no longer than this, so a longer route would never match one.
          maxLength={QUESTION_TOPIC_MAX}
          value={topic}
          onChange={(event) => {
            setTopic(event.currentTarget.value);
          }}
        />
      ) : (
        <Chip.Group multiple value={categories} onChange={setCategories}>
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              Questions
            </Text>
            <Group gap="xs">
              {Object.values(QuestionCategory).map((category) => (
                <Tooltip key={category} label={QUESTION_CATEGORY_HINTS[category].hint}>
                  <Chip value={category} size="xs">
                    {categoryWord(category)}
                  </Chip>
                </Tooltip>
              ))}
            </Group>
          </Stack>
        </Chip.Group>
      )}
      <Stack gap={6}>
        <MultiSelect
          label="Goes To"
          placeholder={
            others.length === 0
              ? 'No one to route to yet'
              : personIds.length === 0
                ? 'Choose who answers'
                : undefined
          }
          data={others.map((p) => ({ value: p.id, label: reachLabel(p, slack) }))}
          nothingFoundMessage="No one yet. Add a person below."
          value={personIds}
          onChange={setPersonIds}
        />
        <Group>
          <Button
            size="compact-sm"
            variant="subtle"
            leftSection={<IconPlus size={14} stroke={1.5} />}
            onClick={() => {
              setKnown(new Set(others.map((p) => p.id)));
              setAddingPerson(true);
            }}
          >
            Add Person
          </Button>
        </Group>
      </Stack>
      <PersonModal
        person={null}
        people={people.data ?? []}
        opened={addingPerson}
        onClose={() => {
          setAddingPerson(false);
        }}
      />
      {save.isError ? (
        <Alert color="red" variant="light">
          {save.error.message}
        </Alert>
      ) : null}
      <ModalActions>
        <Button variant="default" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={!valid} loading={save.isPending} onClick={submit}>
          Save Route
        </Button>
      </ModalActions>
    </Stack>
  );
}
