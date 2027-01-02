import {
  KnowledgeScope,
  settledBy,
  type InterviewQuestion,
  type ProjectViewDto,
} from '@10db/contracts';
import { Alert, Badge, Button, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { TagBadges } from './applies-to';
import classes from './interview-page.module.css';
import { RECORD_TYPE_COLORS, RECORD_TYPE_LABELS } from './interview-words';

/** What one answer comes to so far. */
function Settled({
  project,
  question,
}: {
  readonly project: ProjectViewDto;
  readonly question: InterviewQuestion;
}) {
  const { answer } = question;
  const outcome = settledBy(question);
  if (outcome !== null)
    return (
      <Stack gap={6}>
        <Text size="sm">{outcome.text}</Text>
        <Group gap={6}>
          <Badge size="sm" variant="light" color={RECORD_TYPE_COLORS[outcome.type]}>
            {RECORD_TYPE_LABELS[outcome.type]}
          </Badge>
          <TagBadges scope={KnowledgeScope.Project} tags={question.tags} projectId={project.id} />
        </Group>
      </Stack>
    );
  const picked =
    answer?.kind === 'said' && answer.option !== null ? question.options[answer.option] : undefined;
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed" lineClamp={2}>
        {question.ask}
      </Text>
      <Text size="sm" lineClamp={4}>
        {answer?.kind === 'said'
          ? [picked?.label, answer.words].filter((t) => t !== undefined && t !== '').join('. ')
          : 'Agents decide'}
      </Text>
    </Stack>
  );
}

/** The answers so far, as the records they would become. Each opens its question again. */
export function SettledPane({
  project,
  questions,
  at,
  onQuestion,
  onFinish,
  problem,
}: {
  readonly project: ProjectViewDto;
  readonly questions: readonly InterviewQuestion[];
  /** The question on screen. */
  readonly at: number | null;
  /** Null while the answers are being worded, when none can change. */
  readonly onQuestion: ((index: number) => void) | null;
  /** Stops asking and goes to the drafts; null when there is no question left to stop at. */
  readonly onFinish: (() => void) | null;
  /** Why the answers couldn't be worded, in words. */
  readonly problem: string | null;
}) {
  const answered = questions.flatMap((question, index) =>
    question.answer === null ? [] : [{ question, index }],
  );
  return (
    <Stack gap="sm" component="section" aria-label="What You’ve Settled">
      <Title order={2} fz="sm" fw={600}>
        What You’ve Settled
      </Title>
      {answered.map(({ question, index }) => (
        <Paper
          key={question.ask}
          withBorder
          p="sm"
          component="button"
          type="button"
          className={classes['settled'] ?? ''}
          aria-label={`Change your answer to ${question.ask}`}
          aria-current={index === at}
          disabled={onQuestion === null}
          onClick={() => {
            onQuestion?.(index);
          }}
        >
          <Settled project={project} question={question} />
        </Paper>
      ))}
      <Text size="xs" c="dimmed">
        {answered.length === 0
          ? 'Each answer shows here as the rule or decision it would become.'
          : 'You check these at the end. Nothing is saved until you do.'}
      </Text>
      {onFinish === null || answered.length === 0 ? null : (
        <>
          {problem === null ? null : (
            <Alert color="yellow" variant="light">
              {problem}
            </Alert>
          )}
          <Button size="compact-sm" variant="default" onClick={onFinish}>
            Stop Here and Check
          </Button>
        </>
      )}
    </Stack>
  );
}
