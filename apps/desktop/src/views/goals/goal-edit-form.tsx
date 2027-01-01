import { CriterionState, Title, type GoalCriterionId, type GoalDto } from '@10db/contracts';
import { ActionIcon, Button, Group, Stack, Text } from '@mantine/core';
import { DictatedTextarea, DictatedTextInput } from '../../conversation/dictated-field';
import { IconCircleCheck, IconPlus, IconX } from '@tabler/icons-react';
import { useState } from 'react';
import { useEditGoal } from '../../daemon/goal-queries';
import { useReportUnsaved } from '../../shell/unsaved-guard';

interface Row {
  /** Absent for a criterion added here. */
  readonly id?: GoalCriterionId;
  /** A key for the list, stable while the text changes. */
  readonly key: number;
  readonly text: string;
}

/**
 * Edit Goal: the About This Goal card as a form. Title, objective, what matters most, the notes and the
 * unproven criteria change here; a proven criterion is shown but stays as it is, and tasks change by
 * discussing the goal in a session.
 */
export function GoalEditForm({
  goal,
  onDone,
}: {
  readonly goal: GoalDto;
  readonly onDone: () => void;
}) {
  const edit = useEditGoal(goal.id);
  const [title, setTitle] = useState(goal.title);
  const [objective, setObjective] = useState(goal.objective);
  const [caresMost, setCaresMost] = useState(goal.caresMost ?? '');
  const [description, setDescription] = useState(goal.description);
  const proven = goal.criteria.filter((c) => c.state === CriterionState.Proven);
  const [rows, setRows] = useState<readonly Row[]>(
    goal.criteria
      .filter((c) => c.state === CriterionState.Unproven)
      .map((c, key) => ({ id: c.id, key, text: c.text })),
  );
  const [nextKey, setNextKey] = useState(rows.length);
  const titleOk = Title.safeParse(title.trim()).success;
  const initialRows = goal.criteria.filter((c) => c.state === CriterionState.Unproven);
  // Unsaved words hold a route change or the rail until the builder keeps or discards them.
  useReportUnsaved(
    title !== goal.title ||
      objective !== goal.objective ||
      caresMost !== (goal.caresMost ?? '') ||
      description !== goal.description ||
      rows.length !== initialRows.length ||
      rows.some((r, i) => r.id !== initialRows[i]?.id || r.text !== initialRows[i]?.text),
  );
  const canSave = titleOk && objective.trim() !== '' && rows.every((r) => r.text.trim() !== '');

  const save = () => {
    edit.mutate(
      {
        title: title.trim(),
        objective: objective.trim(),
        caresMost: caresMost.trim(),
        description,
        criteria: rows.map((r) => ({
          ...(r.id === undefined ? {} : { id: r.id }),
          text: r.text.trim(),
        })),
      },
      { onSuccess: onDone },
    );
  };

  return (
    <Stack
      gap="sm"
      component="form"
      aria-label="Edit Goal"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) save();
      }}
    >
      <DictatedTextInput
        label="Title"
        value={title}
        error={
          titleOk
            ? undefined
            : title.trim() === ''
              ? 'A goal needs a title'
              : 'A title is one line, up to the length the board shows'
        }
        onChange={(e) => {
          setTitle(e.currentTarget.value);
        }}
      />
      <DictatedTextarea
        label="Objective"
        autosize
        minRows={2}
        value={objective}
        onChange={(e) => {
          setObjective(e.currentTarget.value);
        }}
      />
      <DictatedTextarea
        label="What matters most"
        autosize
        minRows={1}
        value={caresMost}
        onChange={(e) => {
          setCaresMost(e.currentTarget.value);
        }}
      />
      <DictatedTextarea
        label="Notes"
        description="Markdown"
        autosize
        minRows={3}
        maxRows={12}
        value={description}
        onChange={(e) => {
          setDescription(e.currentTarget.value);
        }}
      />
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          Done When
        </Text>
        {proven.map((c) => (
          <Group key={c.id} gap={8} wrap="nowrap" align="flex-start">
            <IconCircleCheck
              size={16}
              stroke={1.5}
              aria-label="Proven"
              color="var(--mantine-color-green-5)"
              style={{ flex: 'none', marginTop: 2 }}
            />
            <Text size="sm" c="dimmed">
              {c.text}
            </Text>
          </Group>
        ))}
        {rows.map((r, i) => (
          <Group key={r.key} gap={6} wrap="nowrap" align="flex-start">
            <DictatedTextarea
              style={{ flex: 1 }}
              aria-label={`Criterion ${String(i + 1)}`}
              autosize
              minRows={1}
              value={r.text}
              onChange={(e) => {
                const text = e.currentTarget.value;
                setRows(rows.map((x) => (x.key === r.key ? { ...x, text } : x)));
              }}
            />
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Remove criterion ${String(i + 1)}`}
              onClick={() => {
                setRows(rows.filter((x) => x.key !== r.key));
              }}
            >
              <IconX size={14} aria-hidden />
            </ActionIcon>
          </Group>
        ))}
        <Button
          variant="subtle"
          size="compact-sm"
          leftSection={<IconPlus size={14} aria-hidden />}
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setRows([...rows, { key: nextKey, text: '' }]);
            setNextKey(nextKey + 1);
          }}
        >
          Add Criterion
        </Button>
      </Stack>
      <Text size="xs" c="dimmed">
        Tasks change by discussing the goal in a session, so the plan keeps their history.
      </Text>
      {edit.error ? (
        <Text size="sm" c="red" role="alert">
          {edit.error.message}
        </Text>
      ) : null}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={onDone} disabled={edit.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={edit.isPending} disabled={!canSave}>
          Save
        </Button>
      </Group>
    </Stack>
  );
}
