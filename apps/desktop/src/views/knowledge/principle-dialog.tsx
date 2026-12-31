import {
  KnowledgeItemKind,
  PrincipleKind,
  topicKeyFrom,
  type KnowledgeItemDto,
  type TopicKey,
  type ProjectViewDto,
} from '@10db/contracts';
import { Alert, Button, Input, SegmentedControl, Stack, Text } from '@mantine/core';
import { useId, useState, type SyntheticEvent } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { FormModal } from '../../shell/form-modal';
import { PRINCIPLE_KIND_DESCRIPTIONS, PRINCIPLE_KIND_LABELS } from './knowledge-labels';
import { AppliesToField, newApplies, type Applies } from './applies-to-field';
import { DictatedTextarea } from '../../conversation/dictated-field';

export interface PrincipleFields extends Applies {
  readonly statement: string;
  readonly kind: PrincipleKind;
  readonly topicKey: TopicKey;
}

const KINDS: readonly string[] = Object.values(PrincipleKind);
const isKind = (v: string): v is PrincipleKind => KINDS.includes(v);

/** A check the daemon refused over the record: the save goes on, meets the same refusal and says why. */
export const refusedAsTheSaveWouldBe = (failure: unknown): boolean =>
  failure instanceof DaemonRequestError && failure.status >= 400 && failure.status < 500;

/** The record a save would replace, and the fields it was asked about: an edit after it asks again. */
interface Replacing {
  readonly fields: string;
  readonly text: string;
}

const textOf = (record: KnowledgeItemDto): string =>
  record.kind === KnowledgeItemKind.Principle ? record.statement : record.question;

/**
 * New Principle, Edit Principle and Accept Proposal. The topic key is never asked for: a new principle
 * takes it from its statement, and a form that starts from an existing principle or a proposal keeps
 * that one's key. A key decides what a principle replaces, so where the key is not the builder's own
 * record (a new principle, or a proposal an agent keyed), `preview` asks the daemon first, and a save
 * that would replace a current principle names it and waits for Replace. The caller mounts it when the
 * builder opens it, so a form always starts from `initial` or empty.
 */
export function PrincipleDialog({
  project,
  title,
  submitLabel,
  initial,
  part = null,
  fixedTarget,
  suggestAtOnce = false,
  kinds = Object.values(PrincipleKind),
  pending,
  error,
  preview,
  onSubmit,
  onClose,
}: {
  readonly project: ProjectViewDto;
  readonly title: string;
  readonly submitLabel: string;
  readonly initial?: PrincipleFields;
  /** The part a new record starts at; none is the whole project. */
  readonly part?: string | null;
  /** Where the principle goes, said as a line in place of the scope choice, for a caller that decides it. */
  readonly fixedTarget?: string;
  /** Whether the words the form opens with are asked about, because nobody has tagged them. */
  readonly suggestAtOnce?: boolean;
  /** The kinds offered; every kind when absent. */
  readonly kinds?: readonly PrincipleKind[];
  readonly pending: boolean;
  readonly error: string | null;
  /** What saving these fields would replace; absent where saving replaces only what the form opened. */
  readonly preview?: (fields: PrincipleFields) => Promise<KnowledgeItemDto | null>;
  readonly onSubmit: (fields: PrincipleFields) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [statement, setStatement] = useState(initial?.statement ?? '');
  const [kind, setKind] = useState<PrincipleKind>(initial?.kind ?? PrincipleKind.Heuristic);
  const [applies, setApplies] = useState<Applies>(
    initial ? { target: initial.target, tags: initial.tags } : newApplies(project, part),
  );
  // A new record's words are asked about once they are written; a proposal's, which come with no tags, at once.
  const [about, setAbout] = useState(suggestAtOnce ? statement : '');
  const [problem, setProblem] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<Replacing | null>(null);
  const [checking, setChecking] = useState(false);
  const fields: PrincipleFields = {
    ...applies,
    statement: statement.trim(),
    kind,
    topicKey: initial?.topicKey ?? topicKeyFrom(statement),
  };
  const asked = JSON.stringify(fields);
  // A warning about other fields than these says nothing about what saving now would do.
  const shownReplacing = replacing?.fields === asked ? replacing : null;
  const submit = async (event: SyntheticEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!statement.trim()) {
      setProblem('Write the statement.');
      return;
    }
    setProblem(null);
    if (preview && shownReplacing === null) {
      setChecking(true);
      let replaces: KnowledgeItemDto | null = null;
      try {
        replaces = await preview(fields);
      } catch (failure) {
        if (!refusedAsTheSaveWouldBe(failure)) {
          setChecking(false);
          setProblem("Couldn't check what this replaces. Try again.");
          return;
        }
      }
      setChecking(false);
      if (replaces !== null) {
        setReplacing({ fields: asked, text: textOf(replaces) });
        return;
      }
    }
    onSubmit(fields);
  };
  return (
    <FormModal
      opened
      onClose={onClose}
      title={title}
      size="md"
      error={problem ?? error}
      actions={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending || checking}>
            {shownReplacing ? 'Replace' : submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          void submit(event);
        }}
        noValidate
      >
        <Stack gap="sm">
          <DictatedTextarea
            label="Statement"
            data-autofocus
            autosize
            minRows={2}
            value={statement}
            onChange={(e) => {
              setStatement(e.currentTarget.value);
            }}
            onBlur={() => {
              if (statement.trim() !== (initial?.statement ?? '')) setAbout(statement.trim());
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                if (!pending && !checking) event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <Input.Wrapper label="How Agents Use It" labelElement="div">
            <SegmentedControl
              aria-label="How Agents Use It"
              fullWidth
              mt={4}
              value={kind}
              onChange={(next) => {
                if (isKind(next)) setKind(next);
              }}
              data={kinds.map((k) => ({ value: k, label: PRINCIPLE_KIND_LABELS[k] }))}
            />
            <Text size="xs" c="dimmed" mt={6}>
              {PRINCIPLE_KIND_DESCRIPTIONS[kind]}
            </Text>
          </Input.Wrapper>
          {fixedTarget === undefined ? (
            <AppliesToField
              project={project}
              value={applies}
              onChange={setApplies}
              about={about}
              {...(kind === PrincipleKind.Belief ? { verb: 'find this when they search,' } : {})}
            />
          ) : (
            <Text size="xs" c="dimmed">
              {fixedTarget}
            </Text>
          )}
          {shownReplacing ? (
            <Alert color="yellow" variant="light" title="This replaces a current principle">
              “{shownReplacing.text}” has the same topic at this scope. Saving moves it to Past.
            </Alert>
          ) : null}
        </Stack>
      </form>
    </FormModal>
  );
}
