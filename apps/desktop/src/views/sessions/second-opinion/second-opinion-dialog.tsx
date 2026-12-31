import {
  SecondOpinionInclude,
  SecondOpinionLens,
  harnessesOf,
  type Effort,
  type ProjectId,
  type SecondOpinionBody,
  type SecondOpinionPatch,
} from '@10db/contracts';
import { Button, Checkbox, SegmentedControl, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { effortLabel, effortsOf, nameOf } from '../../../conversation/model-menu-options';
import { useAccounts } from '../../../daemon/account-queries';
import { useChatModels } from '../../../daemon/chat-queries';
import { useModels } from '../../../daemon/model-queries';
import {
  useAskSecondOpinion,
  useCancelSecondOpinion,
  usePatchSecondOpinion,
} from '../../../daemon/second-opinion-queries';
import { FormModal } from '../../../shell/form-modal';
import { useFrameSlots } from '../../../shell/frame-slots';
import { INCLUDE_LABEL, LENS_LABEL } from './second-opinion-words';
import { DictatedTextInput, DictatedTextarea } from '../../../conversation/dictated-field';

/** How long a pause in typing waits before the brief is saved. */
const SAVE_BRIEF_MS = 500;

export interface SecondOpinionDialogProps {
  /** The Draft, as the conversation's item holds it: the agent's brief arrives through it. */
  readonly opinion: SecondOpinionBody;
  readonly projectId: ProjectId;
  /** The session's agent, who writes the brief. */
  readonly agent: string;
  /** What the session has to send, so the dialog offers only what applies. */
  readonly has: { readonly plan: boolean; readonly diff: boolean };
  readonly onClose: () => void;
}

/** The form modal where the builder picks who to ask, what to send and presses Ask. */
export function SecondOpinionDialog({
  opinion,
  projectId,
  agent,
  has,
  onClose,
}: SecondOpinionDialogProps) {
  const { listFirst } = useFrameSlots();
  const patch = usePatchSecondOpinion();
  const ask = useAskSecondOpinion();
  const cancel = useCancelSecondOpinion();
  const accounts = useAccounts();
  // What the daemon last answered to a change, until the conversation's item catches up.
  const [saved, setSaved] = useState<{
    readonly after: SecondOpinionBody;
    readonly body: SecondOpinionBody;
  } | null>(null);
  const current = saved?.after === opinion ? saved.body : opinion;
  const [typed, setTyped] = useState<string | null>(null);
  const [typedQuestion, setTypedQuestion] = useState<string | null>(null);
  const brief = typed ?? current.brief;
  const [refusal, setRefusal] = useState<string | null>(null);

  /** Saves a change; false when it was refused, which the form says. */
  const save = (change: SecondOpinionPatch): Promise<boolean> =>
    patch.mutateAsync({ id: opinion.id, ...change }).then(
      (body) => {
        setSaved({ after: opinion, body });
        setRefusal(null);
        return true;
      },
      (error: unknown) => {
        setRefusal(error instanceof Error ? error.message : String(error));
        return false;
      },
    );

  // What was typed and is not saved yet. Esc and the X unmount the dialog with no blur and no pause, so
  // the unmount saves it.
  const unsavedBrief = useRef<string | null>(null);
  const unsavedQuestion = useRef<string | null>(null);
  const saveTyped = (field: 'brief' | 'question', text: string): void => {
    void save({ [field]: text }).then((done) => {
      const unsaved = field === 'brief' ? unsavedBrief : unsavedQuestion;
      if (done && unsaved.current === text) unsaved.current = null;
    });
  };

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const { mutate: patchDraft } = patch;
  useEffect(
    () => () => {
      clearTimer();
      const brief = unsavedBrief.current;
      const question = unsavedQuestion.current;
      if (brief === null && question === null) return;
      patchDraft({
        id: opinion.id,
        ...(brief === null ? {} : { brief }),
        ...(question === null ? {} : { question }),
      });
    },
    [opinion.id, patchDraft],
  );
  const typeBrief = (text: string): void => {
    setTyped(text);
    unsavedBrief.current = text;
    clearTimer();
    timer.current = setTimeout(() => {
      saveTyped('brief', text);
    }, SAVE_BRIEF_MS);
  };
  /** Closes with nothing left to save: the Draft was sent or cancelled. */
  const closeDone = (): void => {
    unsavedBrief.current = null;
    unsavedQuestion.current = null;
    onClose();
  };

  const runnable = (accounts.data ?? []).filter(
    (account) => !account.archived && harnessesOf(account.kind).length > 0,
  );
  const accountId = current.accountId;
  const models = useChatModels(projectId, accountId);
  const rows = new Map(
    (useModels(accountId, accountId !== null).data ?? []).map((r) => [r.model, r]),
  );
  const offered = models.data?.offered ?? [];
  const model = current.model ?? models.data?.default ?? null;
  const efforts = effortsOf(model, rows);
  const accountLabel = runnable.find((a) => a.id === accountId)?.label ?? 'the account you pick';

  const pickAccount = (value: string | null): void => {
    // A model and an effort belong to an account: the daemon puts the new one's own in their place.
    void save({ accountId: runnable.find((a) => a.id === value)?.id ?? null });
  };

  const asking = brief.trim() === '';
  const submit = async (): Promise<void> => {
    clearTimer();
    // Ask sends what the daemon holds, so a brief or question it refused stays here instead.
    if (typed !== null && typed !== current.brief && !(await save({ brief: typed }))) return;
    // A question still being typed is saved first, so Ask sends it.
    if (
      typedQuestion !== null &&
      typedQuestion !== (current.question ?? '') &&
      !(await save({ question: typedQuestion }))
    )
      return;
    ask.mutate(opinion.id, {
      onSuccess: () => {
        closeDone();
      },
      onError: (error) => {
        setRefusal(error.message);
      },
    });
  };

  const applicable = Object.values(SecondOpinionInclude).filter(
    (key) =>
      (key !== SecondOpinionInclude.Plan &&
        key !== SecondOpinionInclude.Mockups &&
        key !== SecondOpinionInclude.Files) ||
      has.plan,
  );
  const included = new Set(current.include);
  const toggle = (key: SecondOpinionInclude, on: boolean): void => {
    const next = Object.values(SecondOpinionInclude).filter((k) =>
      k === key ? on : included.has(k),
    );
    void save({ include: next });
  };

  return (
    <FormModal
      opened
      onClose={onClose}
      title="Second Opinion"
      error={refusal}
      actions={
        <>
          <Button
            variant="default"
            loading={cancel.isPending}
            onClick={() => {
              clearTimer();
              cancel.mutate(opinion.id, { onSuccess: closeDone });
            }}
          >
            Cancel
          </Button>
          <Button
            disabled={asking || accountId === null}
            loading={ask.isPending}
            onClick={() => {
              void submit();
            }}
          >
            Ask
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <Stack gap="xs">
          <Text size="sm" fw={600}>
            Who
          </Text>
          <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="sm" verticalSpacing="xs">
            <Select
              aria-label="Account"
              placeholder="Account"
              allowDeselect={false}
              data={runnable.map((a) => ({ value: a.id, label: a.label }))}
              value={accountId}
              onChange={pickAccount}
            />
            <Select
              aria-label="Model"
              placeholder="Model"
              allowDeselect={false}
              disabled={accountId === null}
              data={offered.map((o) => ({ value: o.model, label: nameOf(o.model, rows) }))}
              value={model}
              onChange={(value) => {
                const keep =
                  current.effort !== null &&
                  value !== null &&
                  effortsOf(value, rows).includes(current.effort);
                void save({ model: value, ...(keep ? {} : { effort: null }) });
              }}
            />
            <Select
              aria-label="Effort"
              placeholder="Effort"
              allowDeselect
              disabled={efforts.length === 0}
              data={efforts.map((e: Effort) => ({ value: e, label: effortLabel(e) }))}
              value={current.effort}
              onChange={(value) => {
                void save({ effort: efforts.find((e) => e === value) ?? null });
              }}
            />
          </SimpleGrid>
          {runnable.length === 1 ? (
            <Text size="xs" c="dimmed">
              Only one account is connected. Another provider gives a more independent view.
            </Text>
          ) : null}
        </Stack>

        <Stack gap="xs">
          <Text size="sm" fw={600}>
            Ask them to
          </Text>
          <SegmentedControl
            fullWidth
            size={listFirst ? 'xs' : 'sm'}
            value={current.lens}
            data={Object.values(SecondOpinionLens).map((lens) => ({
              value: lens,
              label: LENS_LABEL[lens],
            }))}
            onChange={(value) => {
              const lens = Object.values(SecondOpinionLens).find((l) => l === value);
              if (lens !== undefined) void save({ lens });
            }}
          />
          {current.lens === SecondOpinionLens.Question ? (
            <DictatedTextInput
              aria-label="Question"
              placeholder="What do you want to know?"
              value={typedQuestion ?? current.question ?? ''}
              onChange={(event) => {
                setTypedQuestion(event.currentTarget.value);
                unsavedQuestion.current = event.currentTarget.value;
              }}
              onBlur={(event) => {
                saveTyped('question', event.currentTarget.value);
              }}
            />
          ) : null}
        </Stack>

        <Stack gap="xs">
          <Text size="sm" fw={600}>
            What they&apos;ll read
          </Text>
          <DictatedTextarea
            aria-label="Brief"
            autosize
            minRows={5}
            maxRows={14}
            value={brief}
            onChange={(event) => {
              typeBrief(event.currentTarget.value);
            }}
          />
          {brief === '' && typed === null ? (
            <Text size="xs" c="dimmed">
              {agent} is writing the brief…
            </Text>
          ) : null}
        </Stack>

        <Stack gap={4}>
          <Text size="sm" fw={600}>
            Also send
          </Text>
          {applicable.map((key) => (
            <Checkbox
              key={key}
              label={
                <>
                  {INCLUDE_LABEL[key].label}
                  {INCLUDE_LABEL[key].note === undefined ? null : (
                    <Text size="xs" c="dimmed" component="span">
                      {' '}
                      · {INCLUDE_LABEL[key].note}
                    </Text>
                  )}
                </>
              }
              checked={included.has(key)}
              disabled={key === SecondOpinionInclude.Diff && !has.diff}
              onChange={(event) => {
                toggle(key, event.currentTarget.checked);
              }}
            />
          ))}
        </Stack>

        <Checkbox
          label={`Have ${agent} weigh it`}
          checked={current.weigh}
          onChange={(event) => {
            void save({ weigh: event.currentTarget.checked });
          }}
        />
        <Text size="xs" c="dimmed">
          Runs on {accountLabel}, read-only, up to 15 min. The answer comes back here.
        </Text>
      </Stack>
    </FormModal>
  );
}
