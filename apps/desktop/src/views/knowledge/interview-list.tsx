import {
  InterviewState,
  KnowledgeScope,
  NO_TAGS,
  type InterviewDto,
  type InterviewId,
  type ProjectViewDto,
} from '@10db/contracts';
import { Alert, Button, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMessageQuestion } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  useCreateInterview,
  useDismissInterview,
  useFindInterviews,
  useInterviews,
  useStartInterview,
} from '../../daemon/interview-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ControlSize } from '../../shell/control-size';
import { EmptyState } from '../../shell/empty-state';
import { TagBadges } from './applies-to';
import { shortDateText } from './knowledge-labels';
import { NewInterviewDialog } from './new-interview-dialog';

/** Opens one interview in place of Knowledge's lists. */
export function useOpenInterview(): (id: InterviewId) => void {
  const navigate = useNavigate();
  return (interview) => void navigate({ to: '/knowledge', search: { interview } });
}

/** Says why an interview couldn't be looked for or made, where the page has no place for it. */
const sayWhy = (error: Error): void => {
  notifications.show({ color: 'red', message: error.message });
};

/** The tab's controls: read the project for subjects again, or name one. */
export function InterviewActions({ project }: { readonly project: ProjectViewDto }) {
  const interviews = useInterviews(project.id).data;
  const find = useFindInterviews(project.id);
  const create = useCreateInterview(project.id);
  const open = useOpenInterview();
  const [naming, setNaming] = useState(false);
  return (
    <>
      <Button
        size={ControlSize.Toolbar}
        variant="default"
        loading={interviews?.finding === true || find.isPending}
        onClick={() => {
          find.mutate(undefined, { onError: sayWhy });
        }}
      >
        Find Interviews
      </Button>
      <Button
        size={ControlSize.Toolbar}
        onClick={() => {
          setNaming(true);
        }}
      >
        New Interview
      </Button>
      {naming ? (
        <NewInterviewDialog
          project={project}
          pending={create.isPending}
          error={create.error?.message ?? null}
          onSubmit={(about) => {
            create.mutate(about, {
              onSuccess: ({ id }) => {
                open(id);
              },
            });
          }}
          onClose={() => {
            create.reset();
            setNaming(false);
          }}
        />
      ) : null}
    </>
  );
}

/** Where nothing is recorded about a part: an interview about it, started at once. */
export function InterviewAbout({
  project,
  part,
}: {
  readonly project: ProjectViewDto;
  readonly part: string;
}) {
  const create = useCreateInterview(project.id);
  const open = useOpenInterview();
  return (
    <Button
      size="compact-sm"
      variant="light"
      loading={create.isPending}
      // The empty list's own words let presses through to the table under them.
      style={{ pointerEvents: 'auto' }}
      onClick={() => {
        create.mutate(
          { about: '', parts: [part] },
          {
            onSuccess: ({ id }) => {
              open(id);
            },
            onError: sayWhy,
          },
        );
      }}
    >
      Interview Me About This
    </Button>
  );
}

const answeredText = (questions: NonNullable<InterviewDto['questions']>): string =>
  `${String(questions.filter((q) => q.answer !== null).length)} of ${String(questions.length)} answered`;

function InterviewCard({
  project,
  interview,
  first,
}: {
  readonly project: ProjectViewDto;
  readonly interview: InterviewDto;
  /** The one to take first, whose button is the loud one. */
  readonly first: boolean;
}) {
  const start = useStartInterview(project.id);
  const dismiss = useDismissInterview(project.id);
  const open = useOpenInterview();
  const [confirming, setConfirming] = useState(false);
  const { id, title, reason, parts, questions, busy, problem } = interview;
  const answered = questions?.some((q) => q.answer !== null) ?? false;
  const offered = interview.state === InterviewState.Proposed;
  const failure = start.error?.message ?? dismiss.error?.message ?? problem;
  return (
    <Paper withBorder p="md" component="section" aria-label={title}>
      <Group justify="space-between" gap="sm" align="center">
        <Stack gap={6} flex="1 1 320px" miw={0}>
          <Title order={3} fz="sm" fw={600}>
            {title}
          </Title>
          {reason === '' ? null : (
            <Text size="sm" c="dimmed">
              {reason}
            </Text>
          )}
          <Group gap="xs">
            <TagBadges
              scope={KnowledgeScope.Project}
              tags={{ ...NO_TAGS, parts }}
              projectId={project.id}
            />
            {questions === null ? null : (
              <Text size="xs" c="dimmed">
                {answeredText(questions)}
              </Text>
            )}
            {busy === null ? null : (
              <Group gap={6}>
                <Loader size={12} />
                <Text size="xs" c="dimmed">
                  {busy === 'questions' ? 'Writing the questions' : 'Wording your answers'}
                </Text>
              </Group>
            )}
          </Group>
          {failure === null ? null : (
            <Text size="xs" c="var(--mantine-color-error)">
              {failure}
            </Text>
          )}
        </Stack>
        <Group gap="xs" wrap="nowrap">
          <Button
            size="compact-sm"
            variant="subtle"
            color="gray"
            loading={dismiss.isPending}
            onClick={() => {
              if (answered) setConfirming(true);
              else dismiss.mutate(id);
            }}
          >
            {offered ? 'Not Now' : 'Discard'}
          </Button>
          <Button
            size="compact-sm"
            variant={first ? 'filled' : 'default'}
            loading={start.isPending}
            onClick={() => {
              if (offered)
                start.mutate(id, {
                  onSuccess: () => {
                    open(id);
                  },
                });
              else open(id);
            }}
          >
            {offered ? 'Start' : 'Continue'}
          </Button>
        </Group>
      </Group>
      <ConfirmModal
        opened={confirming}
        title="Discard this interview?"
        confirmLabel="Discard"
        destructive
        loading={dismiss.isPending}
        onConfirm={() => {
          // Why it failed shows on the card, under this.
          dismiss.mutate(id, {
            onSettled: () => {
              setConfirming(false);
            },
          });
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        Your answers aren’t saved to Knowledge yet, and they go with it.
      </ConfirmModal>
    </Paper>
  );
}

/** What was settled earlier, one line each: its records are under the other tabs. */
function PastInterviews({ interviews }: { readonly interviews: readonly InterviewDto[] }) {
  if (interviews.length === 0) return null;
  return (
    <Stack gap={4} component="section" aria-label="Finished interviews">
      <Text size="xs" c="dimmed" fw={600}>
        Finished
      </Text>
      {interviews.map(({ id, title, saved, updatedAt }) => (
        <Group key={id} gap="xs" justify="space-between" wrap="nowrap">
          <Text size="sm" truncate>
            {title}
          </Text>
          <Text size="xs" c="dimmed" flex="none">
            {saved === 0 ? 'Nothing saved' : `${String(saved)} saved`} · {shortDateText(updatedAt)}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** The interviews this project could hold, the ones under way first, and the ones already held. */
export function InterviewList({ project }: { readonly project: ProjectViewDto }) {
  const interviews = useInterviews(project.id);
  const find = useFindInterviews(project.id);
  const { data } = interviews;
  if (interviews.isError)
    return (
      <Alert color="red" variant="light">
        {interviews.error.message}
      </Alert>
    );
  if (data === undefined) return <Loader size="sm" />;
  const waiting = [
    ...data.interviews.filter((i) => i.state === InterviewState.Open),
    ...data.interviews.filter((i) => i.state === InterviewState.Proposed),
  ];
  const problem = find.error?.message ?? data.problem;
  return (
    <Stack gap="sm">
      {data.finding ? (
        <Paper withBorder p="md" role="status">
          <Group gap="sm" wrap="nowrap">
            <Loader size="sm" />
            <Text size="sm">
              Reading {project.name}: what agents asked, what you’ve settled and where the work is.
              This takes about a minute.
            </Text>
          </Group>
        </Paper>
      ) : null}
      {problem === null ? null : (
        <Alert color="yellow" variant="light">
          {problem}
        </Alert>
      )}
      {waiting.map((interview, at) => (
        <InterviewCard
          key={interview.id}
          project={project}
          interview={interview}
          first={at === 0}
        />
      ))}
      {waiting.length === 0 && !data.finding ? (
        <EmptyState
          icon={IconMessageQuestion}
          title="Answer Once, and Agents Stop Guessing"
          action={{
            label: 'Find Interviews',
            emphasis: 'filled',
            onClick: () => {
              find.mutate();
            },
          }}
        >
          10db reads what agents asked, what you’ve settled and where the work is, then offers a few
          short interviews about the rest. Your answers become principles and decisions. It uses
          this project’s account and takes about a minute.
        </EmptyState>
      ) : null}
      <PastInterviews interviews={data.interviews.filter((i) => i.state === InterviewState.Done)} />
    </Stack>
  );
}
