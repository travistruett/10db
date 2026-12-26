import {
  OnboardingCommitKind,
  OnboardingState,
  type AppAnswer,
  type OnboardingRunDto,
  type PassDto,
} from '@10db/contracts';
import { Button, Collapse, Group, Stack, Text } from '@mantine/core';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { isRunning, useOnboarding } from '../../daemon/onboarding-queries';
import { WorkItOut } from '../onboarding/work-it-out';

/** What the pass header says while the copy's app waits on Work It Out, from where the project's run stands. */
export function workItOutWaitWords(run: OnboardingRunDto | null): string {
  if (run?.state === OnboardingState.Proved) return 'Pictures wait for 10db.json: Commit it';
  if (run?.state === OnboardingState.Committed)
    return run.commit?.kind === OnboardingCommitKind.PullRequest
      ? 'Pictures wait for 10db.json once its pull request merges'
      : 'Pictures wait for 10db.json: Commit it';
  if (run?.state === OnboardingState.Failed)
    return `Pictures wait for app setup: ${run.failure?.sentence ?? 'App setup failed.'}`;
  return 'Pictures wait for app setup';
}

/**
 * The line of a ready copy whose app waits on Work It Out: why its pictures wait, and the checklist inline.
 * The pass is open for page edits meanwhile; the app starts by itself once the proof is in. A run that
 * failed offers Work It Out, which is the pass's Try Again.
 */
export function WorkItOutWait({
  pass,
  onRetry,
}: {
  readonly pass: PassDto;
  /** Try Again for a copy waiting on Work It Out: the daemon retries the failed run or starts one that repairs. */
  readonly onRetry: (answer?: AppAnswer) => Promise<unknown>;
}) {
  const run = useOnboarding(pass.projectId).data ?? null;
  const [open, setOpen] = useState(false);
  const job = useMutation({ mutationFn: (go: () => Promise<unknown>) => go() });
  const failed = run === null || run.state === OnboardingState.Failed;
  return (
    <Stack gap={4} data-work-it-out-wait>
      <Group gap="xs" wrap="nowrap" align="center">
        <Text size="xs" role="status" lineClamp={2}>
          {workItOutWaitWords(run)}
        </Text>
        {failed ? (
          <Button
            size="compact-xs"
            variant="default"
            loading={job.isPending}
            onClick={() => {
              job.mutate(onRetry);
            }}
          >
            Set Up Again
          </Button>
        ) : null}
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            setOpen((now) => !now);
          }}
        >
          {open ? 'Hide App Setup' : isRunning(run?.state) ? 'Show App Setup' : 'Review'}
        </Button>
      </Group>
      {job.error === null ? null : (
        <Text size="xs" c="red" role="alert">
          {job.error.message}
        </Text>
      )}
      <Collapse expanded={open}>{open ? <WorkItOut projectId={pass.projectId} /> : null}</Collapse>
    </Stack>
  );
}
