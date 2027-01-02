import {
  InterviewRecordType,
  KnowledgeItemKind,
  KnowledgeScope,
  PrincipleStatement,
  type InterviewDraft,
  type InterviewQuestion,
  type InterviewSave,
  type KnowledgeTags,
  type ProjectViewDto,
} from '@10db/contracts';
import {
  Button,
  Checkbox,
  Collapse,
  Group,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import { DictatedTextarea } from '../../conversation/dictated-field';
import { TagBadges } from './applies-to';
import { AppliesToField } from './applies-to-field';
import { RECORD_TYPE_LABELS } from './interview-words';

/** A draft as the builder is leaving it. */
interface Edited {
  readonly draft: InterviewDraft;
  readonly kept: boolean;
  readonly type: InterviewRecordType;
  readonly text: string;
  readonly tags: KnowledgeTags;
  readonly replacing: boolean;
}

const TYPES = Object.values(InterviewRecordType);

/** Whether the record a draft would replace is of the sort it is being saved as: a rule can't replace a decision. */
const canReplace = ({ draft, type }: Edited): boolean =>
  (draft.outcome.replaces?.record.kind === KnowledgeItemKind.Decision) ===
  (type === InterviewRecordType.Decision);

function DraftCard({
  project,
  question,
  edited,
  onChange,
}: {
  readonly project: ProjectViewDto;
  readonly question: InterviewQuestion | undefined;
  readonly edited: Edited;
  readonly onChange: (patch: Partial<Edited>) => void;
}) {
  const [placing, setPlacing] = useState(false);
  const { draft, kept, type, text, tags, replacing } = edited;
  const { replaces } = draft.outcome;
  const words = question?.answer?.kind === 'said' ? question.answer.words : '';
  const valid = PrincipleStatement.safeParse(text).success;
  return (
    <Paper withBorder p="md" component="section" aria-label={draft.outcome.text}>
      <Stack gap="sm">
        <Checkbox
          checked={kept}
          onChange={(e) => {
            onChange({ kept: e.currentTarget.checked });
          }}
          label={question?.ask ?? 'Save this'}
          styles={{ label: { color: 'var(--mantine-color-dimmed)' } }}
        />
        <Collapse expanded={kept}>
          <Stack gap="sm">
            <DictatedTextarea
              aria-label="What is recorded"
              autosize
              minRows={1}
              value={text}
              error={valid ? undefined : 'Between 1 and 500 characters'}
              onChange={(e) => {
                onChange({ text: e.currentTarget.value });
              }}
            />
            {words === '' ? null : (
              <Text size="xs" c="dimmed">
                In your words: “{words}”
              </Text>
            )}
            <Group gap="sm">
              <SegmentedControl
                size="xs"
                aria-label="What it is recorded as"
                data={TYPES.map((value) => ({ value, label: RECORD_TYPE_LABELS[value] }))}
                value={type}
                onChange={(next) => {
                  onChange({ type: next });
                }}
              />
              <TagBadges scope={KnowledgeScope.Project} tags={tags} projectId={project.id} />
              <Button
                size="compact-xs"
                variant="subtle"
                aria-expanded={placing}
                onClick={() => {
                  setPlacing(!placing);
                }}
              >
                {placing ? 'Done' : 'Change Where It Applies'}
              </Button>
            </Group>
            {placing ? (
              <AppliesToField
                project={project}
                value={{
                  target: { scope: KnowledgeScope.Project, projectId: project.id },
                  tags,
                }}
                onChange={(next) => {
                  onChange({ tags: next.tags });
                }}
                scopeFixed
              />
            ) : null}
            {replaces === null || !canReplace(edited) ? null : (
              <Checkbox
                size="xs"
                checked={replacing}
                onChange={(e) => {
                  onChange({ replacing: e.currentTarget.checked });
                }}
                label={`Replace what was there: “${replaces.text}”`}
              />
            )}
          </Stack>
        </Collapse>
      </Stack>
    </Paper>
  );
}

/** Every record the interview would make, to keep, reword, place or leave out. Only Save writes any. */
export function InterviewReview({
  project,
  questions,
  drafts,
  saving,
  error,
  onBack,
  onSave,
}: {
  readonly project: ProjectViewDto;
  readonly questions: readonly InterviewQuestion[];
  readonly drafts: readonly InterviewDraft[];
  readonly saving: boolean;
  /** Why the last save was refused, in words. */
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onSave: (kept: InterviewSave) => void;
}) {
  const [records, setRecords] = useState<readonly Edited[]>(() =>
    drafts.map((draft) => ({
      draft,
      kept: true,
      type: draft.outcome.type,
      text: draft.outcome.text,
      tags: draft.tags,
      replacing: true,
    })),
  );
  const kept = records.filter((r) => r.kept);
  const valid = kept.every((r) => PrincipleStatement.safeParse(r.text).success);
  const left = questions.filter((q) => q.answer?.kind === 'agents_decide').length;
  const submit = (): void => {
    onSave({
      records: kept.map((r) => ({
        question: r.draft.question,
        type: r.type,
        text: r.text.trim(),
        tags: r.tags,
        replaces: r.replacing && canReplace(r) ? (r.draft.outcome.replaces?.record ?? null) : null,
      })),
    });
  };
  return (
    <Stack gap="md" maw={760} mx="auto">
      <Stack gap={4}>
        <Title order={2} fz="md" fw={600}>
          Check What You Settled
        </Title>
        <Text size="sm" c="dimmed">
          {records.length === 0
            ? 'None of your answers makes a rule or a decision, so there is nothing to save.'
            : 'Reword anything that isn’t what you meant, and untick what shouldn’t be kept.'}
          {left === 0
            ? ''
            : ` You left ${String(left)} ${left === 1 ? 'question' : 'questions'} to agents.`}
        </Text>
      </Stack>
      {records.map((edited, index) => (
        <DraftCard
          key={`${String(edited.draft.question)} ${edited.draft.outcome.text}`}
          project={project}
          question={questions[edited.draft.question]}
          edited={edited}
          onChange={(patch) => {
            setRecords((held) => held.map((r, i) => (i === index ? { ...r, ...patch } : r)));
          }}
        />
      ))}
      {error === null ? null : (
        <Text size="sm" c="var(--mantine-color-error)">
          {error}
        </Text>
      )}
      <Group justify="space-between">
        <Button variant="subtle" color="gray" disabled={saving} onClick={onBack}>
          Back to the Questions
        </Button>
        <Button loading={saving} disabled={!valid} onClick={submit}>
          {kept.length === 0 ? 'Finish Without Saving' : `Save ${String(kept.length)}`}
        </Button>
      </Group>
    </Stack>
  );
}
