import {
  INTERVIEW_WORDS_MAX,
  type InterviewId,
  type InterviewQuestion,
  type InterviewReply,
} from '@10db/contracts';
import { Button, Group, Progress, Radio, Stack, Text, Title } from '@mantine/core';
import { IconArrowRight } from '@tabler/icons-react';
import { useState } from 'react';
import { DictatedTextarea } from '../../conversation/dictated-field';
import { BasisList } from './basis-list';
import { keepTyped, typedAnswer, type TypedAnswer } from './unsent-answers';

/** One question: an option, the builder's own words or both, or a way past it. */
export function QuestionForm({
  interview,
  question,
  at,
  of,
  pending,
  error,
  onReply,
  onLeave,
}: {
  readonly interview: InterviewId;
  readonly question: InterviewQuestion;
  readonly at: number;
  readonly of: number;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onReply: (reply: InterviewReply['answer']) => void;
  /** Goes on with a question's answer as it was. */
  readonly onLeave: () => void;
}) {
  const said = question.answer?.kind === 'said' ? question.answer : null;
  const [{ option, words }, setTyped] = useState<TypedAnswer>(
    () => typedAnswer(interview, at) ?? { option: said?.option ?? null, words: said?.words ?? '' },
  );
  const type = (change: Partial<TypedAnswer>): void => {
    const next = { option, words, ...change };
    setTyped(next);
    keepTyped(interview, at, next);
  };
  const picked = option === null ? undefined : question.options[option];
  // An option such as "It depends" puts nothing on record until the builder says what on.
  const needsWords = picked?.outcome === null && words.trim() === '';
  const ready = (option !== null || words.trim() !== '') && !needsWords;
  const submit = (): void => {
    if (!ready || pending) return;
    // The same answer again would throw its drafts away for nothing.
    if (said !== null && said.option === option && said.words === words.trim()) onLeave();
    else onReply({ kind: 'said', option, words: words.trim() });
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Stack gap="md">
        <Group gap="sm">
          <Progress value={(at / of) * 100} w={120} size="sm" aria-label="How far along" />
          <Text size="xs" c="dimmed">
            {at + 1} of {of}
          </Text>
        </Group>
        <Stack gap={6}>
          <Title order={2} fz="md" fw={600}>
            {question.ask}
          </Title>
          {question.why === '' ? null : (
            <Text size="sm" c="dimmed">
              {question.why}
            </Text>
          )}
          <BasisList basis={question.basis} />
        </Stack>
        {question.options.length === 0 ? null : (
          <Radio.Group
            value={option === null ? null : String(option)}
            onChange={(value) => {
              // A second press takes the pick back, for an answer in words alone.
              type({ option: option === Number(value) ? null : Number(value) });
            }}
            aria-label={question.ask}
          >
            <Stack gap="xs">
              {question.options.map(({ label, hint }, index) => (
                <Radio.Card key={label} value={String(index)} p="sm" radius="md">
                  <Group wrap="nowrap" align="flex-start" gap="sm">
                    <Radio.Indicator mt={2} />
                    <div>
                      <Text size="sm" fw={500}>
                        {label}
                      </Text>
                      {hint === null ? null : (
                        <Text size="xs" c="dimmed">
                          {hint}
                        </Text>
                      )}
                    </div>
                  </Group>
                </Radio.Card>
              ))}
            </Stack>
          </Radio.Group>
        )}
        <DictatedTextarea
          aria-label="Your answer in your own words"
          placeholder={
            needsWords
              ? 'Say what it depends on'
              : question.options.length === 0
                ? 'Answer in your own words'
                : 'Add an exception, or answer in your own words'
          }
          autosize
          minRows={2}
          maxRows={10}
          maxLength={INTERVIEW_WORDS_MAX}
          value={words}
          onChange={(e) => {
            type({ words: e.currentTarget.value });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              submit();
            }
          }}
        />
        {error === null ? null : (
          <Text size="sm" c="var(--mantine-color-error)">
            {error}
          </Text>
        )}
        <Group justify="space-between" gap={4}>
          <Group gap={4}>
            <Button
              variant="subtle"
              color="gray"
              px="xs"
              disabled={pending}
              onClick={() => {
                // Skipping what is already answered would take the answer away.
                if (question.answer === null) onReply({ kind: 'skip' });
                else onLeave();
              }}
            >
              {question.answer === null ? 'Skip' : 'Keep This Answer'}
            </Button>
            <Button
              variant="subtle"
              color="gray"
              px="xs"
              disabled={pending}
              title="Agents choose for themselves, and you aren’t asked this again"
              onClick={() => {
                onReply({ kind: 'agents_decide' });
              }}
            >
              Let Agents Decide
            </Button>
          </Group>
          <Button
            type="submit"
            px="md"
            ml="auto"
            disabled={!ready}
            loading={pending}
            rightSection={<IconArrowRight size={16} stroke={1.75} />}
          >
            Next
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
