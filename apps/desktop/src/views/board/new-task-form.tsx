import {
  Delivery,
  TaskStatus,
  type Effort,
  type ModelSetting,
  type ProjectDto,
  type TaskDto,
} from '@10db/contracts';
import { Box, Button, Code, Collapse, Group, List, MultiSelect, Stack, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { AttachTarget, FileChip } from '../../attach';
import { useCreateTask } from '../../daemon/queries';
import { TasksMade, WhereWorkRuns } from '../../shell/where-work-runs';
import { useAttachWithNotice } from './task-attach';
import { boardAreaLabel } from './area-label';
import { criteriaLines } from './areas-text';
import { criteriaToSuggest } from './criteria-to-suggest';
import { LabelWithHelp } from './field-help';
import { draftFor, landingFromDraft, type LandingDraft } from './landing-draft';
import { LandingField } from './landing-field';
import { ModelSettingSelect } from '../settings/model-setting-select';
import { EffortPinSelect } from './task-fields';
import { TitleField, WhyField } from './task-words-fields';
import { useFrameSlots } from '../../shell/frame-slots';
import { DictatedTextarea } from '../../conversation/dictated-field';

const CRITERIA_PLACEHOLDER =
  'One per line, for example:\nSearch shows results in under a second with 10,000 tasks';

/** The form's `id`: a submit button outside it (the modal footer) points at it with `form`. */
export const NEW_TASK_FORM_ID = 'new-task-form';

export interface NewTaskFormProps {
  readonly project: ProjectDto;
  readonly tasks: readonly TaskDto[];
  /** Reports whether a create is in flight and why the last one failed, for the footer to show. */
  readonly onStatus: (status: { readonly pending: boolean; readonly error: string | null }) => void;
  readonly onCreated: (task: TaskDto) => void;
  /** What the form opens with, such as the title of a session the task comes from. */
  readonly initial?: { readonly title: string };
}

export function NewTaskForm({ project, tasks, onStatus, onCreated, initial }: NewTaskFormProps) {
  const { listFirst } = useFrameSlots();
  const create = useCreateTask(project.id);
  const criteriaId = useId();
  const areasId = useId();
  const moreId = useId();
  // What most tasks leave to 10db: folded until asked for, or until something in it is refused.
  const [more, setMore] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [why, setWhy] = useState('');
  const [description, setDescription] = useState('');
  const [criteriaText, setCriteriaText] = useState('');
  // Left empty, 10db's judge picks the areas from what the task says.
  const [areas, setAreas] = useState<string[]>([]);
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [modelSetting, setModelSetting] = useState<ModelSetting | null>(null);
  const [effortPin, setEffortPin] = useState<Effort | null>(null);
  const [landing, setLanding] = useState<LandingDraft>(() => draftFor(project));
  const [landingError, setLandingError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // Held here until the task exists, then sent to it.
  const [files, setFiles] = useState<readonly File[]>([]);
  const openPicker = useRef<() => void>(null);
  const attachWithNotice = useAttachWithNotice();
  // Local delivery commits straight to the checked-out branch: there is no pull request to place.
  const pullRequests = project.delivery === Delivery.PullRequest;

  // Hazards stay out: an agent asks for one with `request_claim`.
  const areaOptions = project.areas.map((a) => ({
    value: a.name,
    label: boardAreaLabel(a.name, project.areas),
  }));
  const dependencyOptions = tasks
    .filter((t) => t.status === TaskStatus.Open)
    .map((t) => ({ value: t.id, label: t.title }));

  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const acceptanceCriteria = criteriaLines(criteriaText);
    if (title.trim() === '') {
      setFormError('Give the task a title');
      return;
    }
    const where = landingFromDraft(landing);
    if (pullRequests && !where.ok) {
      setFormError(null);
      setLandingError(where.error);
      setMore(true);
      return;
    }
    setFormError(null);
    setLandingError(null);
    create.mutate(
      {
        title: title.trim(),
        why: why.trim(),
        description: description.trim(),
        acceptanceCriteria,
        areas,
        // Map back through the task list so the ids keep their branded type.
        dependsOn: tasks.filter((t) => dependsOn.includes(t.id)).map((t) => t.id),
        ...(pullRequests && where.ok ? { landing: where.landing } : {}),
        ...(modelSetting === null ? {} : { modelSetting }),
        ...(effortPin === null ? {} : { effortPin }),
      },
      {
        onSuccess: (task) => {
          // The files go once the task exists; the form closes at once and a notification says how far they are.
          void attachWithNotice(task, files);
          if (acceptanceCriteria.length === 0) criteriaToSuggest.add(task.id);
          onCreated(task);
        },
      },
    );
  };

  const error = formError ?? create.error?.message ?? null;
  const pending = create.isPending;
  useEffect(() => {
    onStatus({ pending, error });
  }, [onStatus, pending, error]);

  return (
    <form id={NEW_TASK_FORM_ID} onSubmit={submit} noValidate>
      <Stack>
        <TitleField value={title} onChange={setTitle} focusOnOpen />
        <DictatedTextarea
          projectId={project.id}
          label="Description"
          autosize
          minRows={2}
          maxRows={10}
          value={description}
          onChange={(e) => {
            setDescription(e.currentTarget.value);
          }}
        />
        {project.authoringPrompts.length > 0 ? (
          <Stack gap={2} data-testid="authoring-prompts">
            {project.authoringPrompts.map((prompt) => (
              <Text key={`${prompt.category}/${prompt.topic ?? ''}`} size="xs" c="dimmed">
                {prompt.line}
              </Text>
            ))}
          </Stack>
        ) : null}
        <Box>
          <LabelWithHelp label="Acceptance Criteria" htmlFor={criteriaId}>
            <Stack gap="xs">
              <Text size="sm">
                What must be true when the task is done. The agent works until each one holds, a
                reviewer agent checks each and asks for a test that proves it
                {project.gateCommand === null ? (
                  ', and you check the finished work yourself.'
                ) : (
                  <>
                    , and the project's gate (<Code>{project.gateCommand}</Code>) runs separately.
                  </>
                )}
              </Text>
              <List size="sm" spacing={4}>
                <List.Item>
                  Instead of "Make search faster", write "Search shows results in under a second
                  with 10,000 tasks".
                </List.Item>
                <List.Item>
                  Instead of "Fix the login bug", write "Signing in with an expired password says
                  so, instead of showing a blank page".
                </List.Item>
              </List>
            </Stack>
          </LabelWithHelp>
          <DictatedTextarea
            projectId={project.id}
            id={criteriaId}
            placeholder={CRITERIA_PLACEHOLDER}
            autosize
            minRows={2}
            maxRows={12}
            value={criteriaText}
            onChange={(e) => {
              setCriteriaText(e.currentTarget.value);
            }}
          />
          <Text size="xs" c="dimmed" mt={6}>
            Not sure yet? Leave it empty, and 10db reads your code and suggests some.
          </Text>
        </Box>
        <AttachTarget
          area={{
            title: 'Drop Files to Attach',
            detail: 'Every session of this task can read them.',
            overWindow: true,
          }}
          inputLabel="Choose files to attach"
          openRef={openPicker}
          onFiles={(dropped) => {
            setFiles((held) => [...held, ...dropped]);
          }}
        >
          <Box>
            <Text size="sm" fw={500} mb={4}>
              Files
            </Text>
            <Stack gap="xs" align="flex-start">
              {files.length > 0 ? (
                <Group component="ul" gap="xs" p={0} m={0} aria-label="Files to attach">
                  {files.map((file, index) => (
                    <FileChip
                      // The same file can be picked twice; its place tells the two apart.
                      key={`${String(index)}:${file.name}`}
                      file={file}
                      onRemove={() => {
                        setFiles((held) => held.filter((_, at) => at !== index));
                      }}
                    />
                  ))}
                </Group>
              ) : null}
              <Group gap="sm">
                <Button
                  variant="default"
                  size="compact-sm"
                  onClick={() => {
                    openPicker.current?.();
                  }}
                >
                  Add Files
                </Button>
                {listFirst ? null : (
                  <Text size="xs" c="dimmed">
                    or drop or paste them anywhere
                  </Text>
                )}
              </Group>
            </Stack>
          </Box>
        </AttachTarget>
        <Box>
          <Button
            variant="subtle"
            color="gray"
            size="compact-sm"
            ml={-8}
            aria-expanded={more}
            aria-controls={moreId}
            rightSection={
              <IconChevronDown
                size={14}
                stroke={1.5}
                aria-hidden
                style={{ rotate: more ? '180deg' : '0deg' }}
              />
            }
            onClick={() => {
              setMore((was) => !was);
            }}
          >
            {more ? 'Fewer Options' : 'More Options'}
          </Button>
          <Collapse expanded={more} id={moreId}>
            <Stack pt="sm">
              <WhyField value={why} onChange={setWhy} />
              {areaOptions.length > 1 ? (
                <Box>
                  <LabelWithHelp label="Areas" htmlFor={areasId}>
                    <Text size="sm">
                      The parts of the project this task may change. 10db keeps the agent's edits
                      inside them, and runs tasks in different areas at the same time. Left empty,
                      10db picks the area from what you write.
                    </Text>
                  </LabelWithHelp>
                  <MultiSelect
                    id={areasId}
                    data={areaOptions}
                    value={areas}
                    onChange={setAreas}
                    searchable
                  />
                </Box>
              ) : null}
              <MultiSelect
                label="Depends On"
                data={dependencyOptions}
                value={dependsOn}
                onChange={setDependsOn}
                searchable
                clearable
              />
              <ModelSettingSelect
                label="Model"
                description="Applies to every step of the task. A model the account does not offer stops the task from starting; it is never swapped for another."
                accountIds={[project.accountId]}
                value={modelSetting}
                noneLabel="Let 10db choose"
                onChange={setModelSetting}
              />
              <EffortPinSelect
                label="Effort"
                description="For every step. Automatic follows the playbook."
                value={effortPin}
                onChange={setEffortPin}
              />
              {pullRequests ? (
                <LandingField
                  baseBranch={project.baseBranch}
                  value={landing}
                  error={landingError}
                  onChange={(draft) => {
                    setLanding(draft);
                    setLandingError(null);
                  }}
                />
              ) : null}
            </Stack>
          </Collapse>
        </Box>
        <WhereWorkRuns project={project} tasks={TasksMade.One} />
      </Stack>
    </form>
  );
}
