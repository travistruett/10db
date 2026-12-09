import {
  OnboardingCommitKind,
  OnboardingState,
  type AppAnswer,
  type OnboardingRunDto,
  type PassDto,
} from '@10db/contracts';
import { Button, Collapse, Group, Stack, Text } from '@mantine/core';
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
    return `Pictures wait for Work It Out: ${run.failure?.sentence ?? "10db couldn't work out the app."}`;
  return 'Pictures wait for Work It Out';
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
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const retry = async (): Promise<void> => {
    setBusy(true);
    setRefusal(null);
    try {
      await onRetry();
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The daemon refused.');
    } finally {
      setBusy(false);
    }
  };
  const failed = run === null || run.state === OnboardingState.Failed;
  return (
    <Stack gap={4} data-work-it-out-wait>
      <Group gap="xs" wrap="nowrap" align="center">
        <Text size="xs" role="status" lineClamp={2}>
          {workItOutWaitWords(run)}
        </Text>
        {failed ? (
          <Button size="compact-xs" variant="default" loading={busy} onClick={() => void retry()}>
            Work It Out
          </Button>
        ) : null}
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            setOpen((now) => !now);
          }}
        >
          {open ? 'Hide Checklist' : isRunning(run?.state) ? 'Show Checklist' : 'Review'}
        </Button>
      </Group>
      {refusal === null ? null : (
        <Text size="xs" c="red" role="alert">
          {refusal}
        </Text>
      )}
      <Collapse expanded={open}>
        {open ? <WorkItOut projectId={pass.projectId} place="workbench" /> : null}
      </Collapse>
    </Stack>
  );
}
