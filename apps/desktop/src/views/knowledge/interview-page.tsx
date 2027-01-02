import {
  InterviewState,
  nextQuestion,
  type InterviewDto,
  type InterviewId,
  type InterviewReply,
  type InterviewSave,
  type ProjectViewDto,
} from '@10db/contracts';
import { Alert, Button, Container, Group, Loader, Paper, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMessageQuestion } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  useAnswerInterview,
  useFinishInterview,
  useInterviews,
  useSaveInterview,
  useStartInterview,
} from '../../daemon/interview-queries';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import classes from './interview-page.module.css';
import { InterviewReview } from './interview-review';
import { INTERVIEWS_TAB } from './interviews-tab';
import { QuestionForm } from './question-form';
import { SettledPane } from './settled-pane';
import { dropInterview, dropTyped } from './unsent-answers';

/** One thing at a time in the middle of the page: what is being waited for, or what went wrong and the way on. */
function Waiting({
  children,
  problem,
  action,
  loading,
  onAction,
}: {
  /** What a model is doing now; null when it stopped. */
  readonly children: string | null;
  readonly problem: string | null;
  readonly action: string;
  readonly loading: boolean;
  readonly onAction: () => void;
}) {
  if (children !== null)
    return (
      <Paper withBorder p="lg" role="status">
        <Group gap="sm" wrap="nowrap">
          <Loader size="sm" />
          <Text size="sm">{children}</Text>
        </Group>
      </Paper>
    );
  return (
    <Stack gap="sm" align="flex-start">
      {problem === null ? null : (
        <Alert color="yellow" variant="light" w="100%">
          {problem}
        </Alert>
      )}
      <Button loading={loading} onClick={onAction}>
        {action}
      </Button>
    </Stack>
  );
}

/** The questions one at a time, beside what the answers so far would put on record. */
function Questions({
  project,
  interview,
  questions,
  onCheck,
}: {
  readonly project: ProjectViewDto;
  readonly interview: InterviewDto;
  readonly questions: NonNullable<InterviewDto['questions']>;
  /** Shows the drafts as soon as there are any. */
  readonly onCheck: () => void;
}) {
  const answer = useAnswerInterview(project.id, interview.id);
  const finish = useFinishInterview(project.id, interview.id);
  // A question the builder went back to; otherwise the next one waiting.
  const [chosen, setChosen] = useState<number | null>(null);
  const at = chosen ?? nextQuestion(questions);
  const question = at === null ? undefined : questions[at];
  const wording = interview.busy === 'drafts' || finish.isPending;
  const check = (): void => {
    onCheck();
    // Drafts stand until an answer changes, and wording them costs a question.
    if (interview.drafts === null) finish.mutate();
  };
  const leave = (): void => {
    if (at !== null) dropTyped(interview.id, at);
    setChosen(null);
    if (nextQuestion(questions) === null) check();
  };
  const reply = (body: InterviewReply['answer']): void => {
    if (at === null) return;
    finish.reset();
    answer.mutate(
      { question: at, answer: body },
      {
        onSuccess: (next) => {
          // What was typed before a skip is there when the question comes round again.
          if (body.kind !== 'skip') dropTyped(interview.id, at);
          setChosen(null);
          onCheck();
          // The last answer leads straight to what they all become.
          if (next.questions !== null && nextQuestion(next.questions) === null) finish.mutate();
        },
      },
    );
  };
  return (
    <div className={classes['page']}>
      <div className={classes['split']}>
        {wording ? (
          <Waiting problem={null} action="" loading={false} onAction={() => undefined}>
            Wording your answers as principles and decisions. You check each one next.
          </Waiting>
        ) : at === null || question === undefined ? (
          <Waiting
            problem={finish.error?.message ?? interview.problem}
            action="Check What You Settled"
            loading={finish.isPending}
            onAction={check}
          >
            {null}
          </Waiting>
        ) : (
          <QuestionForm
            // Each question starts from its own answer.
            key={at}
            interview={interview.id}
            question={question}
            at={at}
            of={questions.length}
            pending={answer.isPending}
            error={answer.error?.message ?? null}
            onReply={reply}
            onLeave={leave}
          />
        )}
        <SettledPane
          project={project}
          questions={questions}
          at={at}
          onQuestion={wording ? null : setChosen}
          onFinish={wording || at === null ? null : check}
          problem={finish.error?.message ?? interview.problem}
        />
      </div>
    </div>
  );
}

/** One interview in place of Knowledge's lists: its questions, then the records they become. */
export function InterviewPage({
  project,
  id,
}: {
  readonly project: ProjectViewDto;
  readonly id: InterviewId;
}) {
  const navigate = useNavigate();
  const interviews = useInterviews(project.id);
  const start = useStartInterview(project.id);
  const save = useSaveInterview(project.id, id);
  // Going back to the questions keeps the drafts until an answer changes them.
  const [asking, setAsking] = useState(false);
  const leave = (): void => void navigate({ to: '/knowledge', search: { tab: INTERVIEWS_TAB } });
  // Saved from here and not from the drafts, which leave the page with the save and would take what follows it along.
  const keep = (kept: InterviewSave): void => {
    save.mutate(kept, {
      onSuccess: ({ saved, title, questions: asked }) => {
        dropInterview(id, asked ?? []);
        notifications.show({
          message:
            saved === 0
              ? `Finished “${title}” with nothing saved.`
              : `Saved ${String(saved)} ${saved === 1 ? 'record' : 'records'} from “${title}”. Agents get them from their next task.`,
        });
        leave();
      },
    });
  };
  const interview = interviews.data?.interviews.find((i) => i.id === id);
  const { questions = null, drafts = null } = interview ?? {};
  const body =
    interviews.data === undefined ? (
      interviews.isError ? (
        <Alert color="red" variant="light">
          {interviews.error.message}
        </Alert>
      ) : (
        <Loader size="sm" />
      )
    ) : interview?.state === InterviewState.Done && !save.isIdle ? (
      // Saved from here, and on the way back to the list.
      <Loader size="sm" />
    ) : interview === undefined || interview.state === InterviewState.Done ? (
      <EmptyState
        icon={IconMessageQuestion}
        title={interview === undefined ? 'No Such Interview' : 'This Interview Is Finished'}
        action={{ label: 'All Interviews', onClick: leave }}
      >
        {interview === undefined
          ? `It was discarded, or it belongs to another project than ${project.name}.`
          : 'What you saved from it is under Principles and Decisions.'}
      </EmptyState>
    ) : questions === null ? (
      <Waiting
        problem={start.error?.message ?? interview.problem}
        action="Write the Questions"
        loading={start.isPending}
        onAction={() => {
          start.mutate(id);
        }}
      >
        {interview.busy === 'questions'
          ? 'Reading the code and what you’ve already settled, then writing the questions. This takes about a minute, and you can leave this page.'
          : null}
      </Waiting>
    ) : drafts !== null && !asking ? (
      <InterviewReview
        id={id}
        project={project}
        questions={questions}
        drafts={drafts}
        saving={save.isPending}
        error={save.error?.message ?? null}
        onBack={() => {
          setAsking(true);
        }}
        onSave={keep}
      />
    ) : (
      <Questions
        project={project}
        interview={interview}
        questions={questions}
        onCheck={() => {
          setAsking(false);
        }}
      />
    );
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow
        title={interview?.title ?? 'Interview'}
        meta={<ScopeBadge name={project.name} />}
        actions={
          <Button size="compact-sm" variant="subtle" color="gray" onClick={leave}>
            {interview?.state === InterviewState.Open ? 'Finish Later' : 'Close'}
          </Button>
        }
      />
      {body}
    </Container>
  );
}
