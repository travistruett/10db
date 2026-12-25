import {
  AppStartChoice,
  PassCopyState,
  PassCopyWaitKind,
  VerifyStep,
  passVerdictBlocksEveryRoute,
  verdictSentence,
  type AppAnswer,
  type PassDto,
} from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { WorkItOutWait } from './work-it-out-wait';

/**
 * What the pass header says of a ready copy's app after it answers: that its sign-in and first page are being
 * checked, why its pictures are blocked (with Try Again), or that its app waits for memory. A passing check says
 * nothing. The copy stays ready whatever this finds, so pages can still be edited.
 */
export function PicturesLine({
  pass,
  onRetry,
}: {
  readonly pass: PassDto;
  /** Checks the app again, or answers the memory ask it shows. */
  readonly onRetry: (answer?: AppAnswer) => Promise<unknown>;
}) {
  const { copy } = pass;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  if (copy.state !== PassCopyState.Ready) return null;
  const run = async (answer?: AppAnswer): Promise<void> => {
    setBusy(true);
    setRefusal(null);
    try {
      await onRetry(answer);
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : 'The daemon refused.');
    } finally {
      setBusy(false);
    }
  };
  if (copy.wait?.kind === PassCopyWaitKind.WorkItOut)
    return <WorkItOutWait pass={pass} onRetry={onRetry} />;
  const memory = copy.wait?.kind === PassCopyWaitKind.Memory ? copy.wait : null;
  const refused =
    refusal === null ? null : (
      <Text size="xs" c="red" role="alert">
        {refusal}
      </Text>
    );
  if (memory !== null)
    return (
      <Stack gap={4}>
        <Text size="xs" role="status">
          {`Waiting for memory: ${memory.ask?.sentence ?? "the app starts when another copy's app stops or memory frees up."}`}
        </Text>
        {memory.ask === null ? (
          <Button
            size="compact-xs"
            variant="default"
            loading={busy}
            onClick={() => {
              void run({ choice: AppStartChoice.Cancel, stops: null });
            }}
          >
            Cancel
          </Button>
        ) : (
          <AppBudgetAskView
            ask={memory.ask}
            busy={busy}
            onAnswer={(answer) => {
              void run(answer);
            }}
            onCancel={() => {
              void run({ choice: AppStartChoice.Cancel, stops: null });
            }}
          />
        )}
        {refused}
      </Stack>
    );
  const { verdict } = copy;
  if (verdict === null)
    return (
      <Text size="xs" c="dimmed" role="status">
        Checking pictures…
      </Text>
    );
  if (verdict.failed === null) return null;
  const shared = passVerdictBlocksEveryRoute(verdict);
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="nowrap" align="center">
        <Text size="xs" c="red" role="status" lineClamp={2}>
          {shared
            ? `Pictures blocked: ${verdictSentence(verdict)}`
            : verdict.failed === VerifyStep.Picture
              ? `Picture for ${verdict.route ?? 'the first page'} failed. ${verdict.problem ?? ''}`
              : verdictSentence(verdict)}
        </Text>
        <Button
          size="compact-xs"
          variant="default"
          style={{ flexShrink: 0 }}
          loading={busy}
          onClick={() => {
            void run();
          }}
        >
          {shared ? 'Try Again' : 'Recheck Page'}
        </Button>
      </Group>
      {refused}
    </Stack>
  );
}
