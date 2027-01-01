import type { ProjectViewDto } from '@10db/contracts';
import { Button, Stack, Text } from '@mantine/core';
import { useId, useState, type SyntheticEvent } from 'react';
import { FormModal } from '../../shell/form-modal';
import { AppliesToField, newApplies, type Applies } from './applies-to-field';
import { DictatedTextInput, DictatedTextarea } from '../../conversation/dictated-field';

export interface DecisionFields extends Applies {
  readonly question: string;
  readonly choice: string;
  readonly rationale: string;
}

/**
 * New Decision and Edit Decision. The caller mounts it when the builder opens it, so a form always
 * starts from `initial` (an edit) or empty (a new one).
 */
export function DecisionDialog({
  project,
  title,
  submitLabel,
  initial,
  part = null,
  fixedTarget,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly title: string;
  readonly submitLabel: string;
  readonly initial?: DecisionFields;
  /** The part a new record starts at; none is the whole project. */
  readonly part?: string | null;
  /** Where the decision goes, said as a line in place of the scope choice, for a caller that decides it. */
  readonly fixedTarget?: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onSubmit: (fields: DecisionFields) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [question, setQuestion] = useState(initial?.question ?? '');
  const [choice, setChoice] = useState(initial?.choice ?? '');
  const [rationale, setRationale] = useState(initial?.rationale ?? '');
  const [applies, setApplies] = useState<Applies>(
    initial ? { target: initial.target, tags: initial.tags } : newApplies(project, part),
  );
  const [about, setAbout] = useState('');
  const written = [question, choice, rationale].map((text) => text.trim());
  const settle = (): void => {
    const before = [initial?.question, initial?.choice, initial?.rationale].join(' ');
    // Asked about once it is whole: a question alone rarely says where its answer applies.
    if (written.every((text) => text !== '') && written.join(' ') !== before)
      setAbout(written.join(' '));
  };
  const [missing, setMissing] = useState(false);
  const submit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const fields = {
      question: question.trim(),
      choice: choice.trim(),
      rationale: rationale.trim(),
    };
    if (!fields.question || !fields.choice || !fields.rationale) {
      setMissing(true);
      return;
    }
    setMissing(false);
    onSubmit({ ...applies, ...fields });
  };
  return (
    <FormModal
      opened
      onClose={onClose}
      title={title}
      size="md"
      error={missing ? 'Fill in the question, the choice and the rationale.' : error}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <Stack gap="sm">
          <DictatedTextInput
            label="Question"
            data-autofocus
            value={question}
            onChange={(e) => {
              setQuestion(e.currentTarget.value);
            }}
            onBlur={settle}
          />
          <DictatedTextInput
            label="Choice"
            value={choice}
            onChange={(e) => {
              setChoice(e.currentTarget.value);
            }}
            onBlur={settle}
          />
          <DictatedTextarea
            label="Rationale"
            autosize
            minRows={2}
            value={rationale}
            onChange={(e) => {
              setRationale(e.currentTarget.value);
            }}
            onBlur={settle}
          />
          {fixedTarget === undefined ? (
            <AppliesToField project={project} value={applies} onChange={setApplies} about={about} />
          ) : (
            <Text size="xs" c="dimmed">
              {fixedTarget}
            </Text>
          )}
        </Stack>
      </form>
    </FormModal>
  );
}
