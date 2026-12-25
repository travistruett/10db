import {
  AppPhase,
  TaskPreviewState,
  type BatchDto,
  type TaskDto,
  type TaskPreviewDto,
} from '@10db/contracts';
import { Box, Button, Group, Progress, Stack, Text } from '@mantine/core';
import { IconPlayerPlay } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useOpenTaskInEditor, useStopTaskPreview } from '../../daemon/task-preview-queries';
import { closePreview, previewShownFor } from '../../desktop/preview';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { useNow } from '../../shell/relative';
import { ShowAllFold } from '../../shell/show-all-fold';
import classes from './try-it-panel.module.css';
import { useTryIt, type TryIt } from './use-try-it';

// Trying a task is how the builder judges it, so it is a panel of its own near the top of the Brief: what they will
// get and how long it takes, then how far the start is, then where the app is, and what went wrong if it did.

const PHASE_WORDS: Readonly<Record<AppPhase, string>> = {
  [AppPhase.Cut]: 'Making a copy of the code',
  [AppPhase.Setup]: 'Setting up the copy',
  [AppPhase.Start]: 'Starting the app',
  [AppPhase.SignIn]: 'Signing you in',
  [AppPhase.Wait]: 'Waiting for memory',
};

/** About six lines of what a failed start printed: its end is the part that says why. */
const OUTPUT_PX = 112;

/** A bar never reads as finished while the app is still on its way. */
const NEARLY = 95;

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** A length of time as a person says it: "20 s", "8 min". */
function roughly(ms: number): string {
  return ms < 90 * SECOND
    ? `${String(Math.max(5, Math.round(ms / SECOND / 5) * 5))} s`
    : `${String(Math.round(ms / MINUTE))} min`;
}

/** How long something has taken so far: "12 s", "3 min". */
function soFar(ms: number): string {
  return ms < MINUTE
    ? `${String(Math.max(0, Math.floor(ms / SECOND)))} s`
    : `${String(Math.floor(ms / MINUTE))} min`;
}

/** What starting it takes, before it starts: the wait and the memory, as far as 10db has measured them. */
function costWords({ expect, committedOnly }: TaskPreviewDto): string | null {
  if (expect === null) return null;
  const memory = `about ${(expect.bytes / 1e9).toFixed(1)} GB of memory`;
  const wait = expect.ms === null ? null : `Ready in about ${roughly(expect.ms)}`;
  const words = wait === null ? `Uses ${memory}, a first guess.` : `${wait}, using ${memory}.`;
  return committedOnly ? `${words} Runs the committed work only.` : words;
}

/** The step the start is on and the last thing it printed, with a bar that fills where the step's length is known. */
function Starting({ preview }: { readonly preview: TaskPreviewDto }) {
  const now = useNow(SECOND);
  const { start, expect } = preview;
  const phase = start?.phase ?? AppPhase.Start;
  const elapsed = start === null ? 0 : now - Date.parse(start.phaseSince);
  const whole = phase === AppPhase.Start ? (expect?.ms ?? null) : null;
  return (
    <Stack gap={8} role="status">
      <Group justify="space-between" gap="sm" wrap="nowrap">
        <Text size="sm">{PHASE_WORDS[phase]}</Text>
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {whole === null ? soFar(elapsed) : `${soFar(elapsed)} of about ${roughly(whole)}`}
        </Text>
      </Group>
      <Progress
        size="sm"
        radius="xl"
        aria-label="Starting the app"
        striped={whole === null}
        animated={whole === null}
        value={whole === null ? 100 : Math.min(NEARLY, (elapsed / whole) * 100)}
      />
      {start?.doing == null ? null : (
        <Text size="xs" ff="monospace" c="dimmed" truncate>
          {start.doing}
        </Text>
      )}
    </Stack>
  );
}

/** Why the last start came to nothing, with the end of what it printed. */
function Failure({ problem, output }: { readonly problem: string; readonly output: string }) {
  return (
    <Stack gap="xs" className={classes['failure']} role="alert">
      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
        {problem}
      </Text>
      {output === '' ? null : (
        <ShowAllFold maxHeight={OUTPUT_PX}>
          <Text size="xs" ff="monospace" c="dimmed" className={classes['output']}>
            {output}
          </Text>
        </ShowAllFold>
      )}
    </Stack>
  );
}

interface Face {
  readonly title: string;
  readonly state: 'rest' | 'starting' | 'running' | 'failed';
  readonly body: ReactNode;
}

function faceOf(preview: TaskPreviewDto, tryIt: TryIt): Face {
  const { failure, url } = preview;
  const lost = tryIt.problem ?? failure?.problem ?? null;
  if (tryIt.elsewhere !== null)
    return {
      title: 'Try it yourself',
      state: 'rest',
      body: (
        <Text size="sm" c="dimmed">{`Its app runs on ${tryIt.elsewhere}, so open it there.`}</Text>
      ),
    };
  if (preview.state === TaskPreviewState.Running && url !== null)
    return {
      title: 'Running',
      state: 'running',
      body: (
        <Stack gap={4}>
          <Text size="sm" c="dimmed">
            <Text span inherit ff="monospace" c="var(--mantine-color-text)">
              {new URL(url).host}
            </Text>
            {tryIt.inWindow
              ? '. Point at anything in its window, and your note lands here for the next run.'
              : '. It stops by itself once nobody uses it.'}
          </Text>
          {/* Opening it can fail while it runs: Stop stays, under why it did not open. */}
          {tryIt.problem === null ? null : (
            <Text size="sm" c="red" role="alert" style={{ overflowWrap: 'anywhere' }}>
              {`It is running, but it didn't open: ${tryIt.problem}`}
            </Text>
          )}
        </Stack>
      ),
    };
  if (preview.state === TaskPreviewState.Waiting)
    return {
      title: 'Waiting for memory',
      state: 'starting',
      body: (
        <Text size="sm" c="dimmed">
          Starts when another copy's app stops or memory frees up.
        </Text>
      ),
    };
  if (preview.state === TaskPreviewState.Starting || tryIt.busy)
    return { title: 'Getting it ready', state: 'starting', body: <Starting preview={preview} /> };
  if (lost !== null)
    return {
      title: "The app didn't start",
      state: 'failed',
      body: <Failure problem={lost} output={failure?.problem === lost ? failure.output : ''} />,
    };
  if (preview.left !== null)
    return {
      title: 'Something is still running',
      state: 'rest',
      body: (
        <Text size="sm" c="dimmed">
          {preview.left.by ?? 'Something'} still answers at{' '}
          <Text span inherit ff="monospace" c="var(--mantine-color-text)">
            {new URL(preview.left.url).host}
          </Text>
          , where this app ran. 10db can't prove the app started it, so it left it running. If you
          don't need it, end it yourself to free the address.
        </Text>
      ),
    };
  const cost = costWords(preview);
  return {
    title: 'Try it yourself',
    state: 'rest',
    body: (
      <Stack gap={2}>
        <Text size="sm">
          Runs this task's version of the app at an address of its own, beside yours.
        </Text>
        {cost === null ? null : (
          <Text size="xs" c="dimmed">
            {cost}
          </Text>
        )}
      </Stack>
    ),
  };
}

/**
 * The task's own app, tried from its drawer: started, watched while it starts, opened, marked up and stopped, and
 * its code opened in the builder's editor. Nothing for a task with neither an app to run nor a copy to open.
 */
export function TryItPanel({
  task,
  batch,
  primary,
}: {
  readonly task: Pick<TaskDto, 'id' | 'projectId'>;
  readonly batch: Pick<BatchDto, 'passId'> | undefined;
  /** Nothing above it is the thing to press, so this is. */
  readonly primary: boolean;
}) {
  const tryIt = useTryIt(task, batch, { shows: true });
  const stop = useStopTaskPreview();
  const editor = useOpenTaskInEditor();
  const { preview, ask } = tryIt;
  if (preview === null || !(tryIt.offered || preview.codeStands)) return null;
  const openCode =
    preview.codeStands && tryIt.elsewhere === null ? (
      <Button
        size="sm"
        variant="default"
        loading={editor.isPending}
        onClick={() => {
          editor.mutate(task.id);
        }}
      >
        Open in Editor
      </Button>
    ) : null;
  const refused = stop.error ?? editor.error;
  if (!tryIt.offered)
    return openCode === null ? null : (
      <Box className={classes['panel']} data-testid="try-it">
        <Group justify="space-between" gap="sm">
          <Text size="sm">Its code is in a copy of its own.</Text>
          {openCode}
        </Group>
        <Refusal error={refused} />
      </Box>
    );
  const face = faceOf(preview, tryIt);
  const running = face.state === 'running';
  const starting = face.state === 'starting';
  return (
    <Box className={classes['panel']} data-testid="try-it" data-state={face.state}>
      <Stack gap="sm">
        <Stack gap={6}>
          <Group gap={8}>
            {running ? <span className={classes['live']} aria-hidden /> : null}
            <Text className={classes['title']}>{face.title}</Text>
          </Group>
          {face.body}
        </Stack>
        {ask === null ? null : (
          <AppBudgetAskView
            ask={ask}
            busy={tryIt.busy}
            onAnswer={tryIt.run}
            onCancel={tryIt.dismissAsk}
          />
        )}
        <Group gap="xs">
          {starting || ask !== null || tryIt.elsewhere !== null ? null : (
            <Button
              size="sm"
              variant={primary ? 'filled' : 'default'}
              {...(running
                ? {}
                : { leftSection: <IconPlayerPlay size={15} stroke={1.75} aria-hidden /> })}
              onClick={() => {
                stop.reset();
                tryIt.run();
              }}
            >
              {running ? 'Open App' : face.state === 'failed' ? 'Try Again' : 'Try It'}
            </Button>
          )}
          {openCode}
          {starting || (running && preview.mayStop) ? (
            <Button
              size="sm"
              // Alone in its row it needs an edge of its own, to line up with the words above it.
              {...(starting && openCode === null
                ? { variant: 'default' }
                : { variant: 'subtle', color: 'gray' })}
              loading={stop.isPending}
              onClick={() => {
                // Its window would be left showing an app that has gone.
                if (previewShownFor(task.projectId) === task.id) void closePreview(task.projectId);
                stop.mutate(task.id);
              }}
            >
              {running ? 'Stop' : 'Cancel'}
            </Button>
          ) : null}
        </Group>
        <Refusal error={refused} />
      </Stack>
    </Box>
  );
}

function Refusal({ error }: { readonly error: Error | null }) {
  if (error === null) return null;
  return (
    <Text size="sm" c="red" role="alert">
      {error.message}
    </Text>
  );
}
