import { ReviewLinkProgress, ReviewLinkState, type ReviewLinkDto } from '@10db/contracts';
import {
  Box,
  Button,
  CopyButton,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
} from '@mantine/core';
import { IconCheck, IconCircleDashed, IconCopy, IconX } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import { LinkAction, useLinkAction, useReviewLinkUrl } from '../../daemon/review-link-queries';
import { useNow } from '../../shell/relative';
import { ShareStepState, shareSteps } from './share-steps';
import { snapshotLabel } from './review-snapshot';
import { ModalActions } from '../../shell/modal-actions';

function StepIcon({ state }: { readonly state: ShareStepState }) {
  switch (state) {
    case ShareStepState.Done:
      return (
        <ThemeIcon size={18} radius="xl" color="teal" variant="light">
          <IconCheck size={12} />
        </ThemeIcon>
      );
    case ShareStepState.Running:
      return <Loader size={16} />;
    case ShareStepState.Failed:
      return (
        <ThemeIcon size={18} radius="xl" color="red" variant="light">
          <IconX size={12} />
        </ThemeIcon>
      );
    case ShareStepState.Waiting:
      return <IconCircleDashed size={18} stroke={1.5} color="var(--mantine-color-dimmed)" />;
  }
}

function Step({
  state,
  label,
  detail,
}: {
  readonly state: ShareStepState;
  readonly label: string;
  readonly detail: string | null;
}) {
  return (
    <Group gap="sm" wrap="nowrap" align="flex-start">
      <Box w={18} style={{ flex: 'none' }}>
        <StepIcon state={state} />
      </Box>
      <Stack gap={0}>
        <Text
          size="sm"
          {...(state === ShareStepState.Waiting ? { c: 'dimmed' } : {})}
          {...(state === ShareStepState.Failed ? { c: 'red' } : {})}
        >
          {label}
        </Text>
        {detail === null ? null : (
          <Text size="xs" c={state === ShareStepState.Failed ? 'red' : 'dimmed'}>
            {detail}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

function Subtitle({ link }: { readonly link: ReviewLinkDto }) {
  return (
    <Text size="sm" c="dimmed">
      {`${link.pageLabel} for ${link.name} · Opens on ${link.route}`}
      <br />
      {snapshotLabel(link)}. Share again to include later edits.
    </Text>
  );
}

/** What a link that waits for memory says; null for one that does not wait. */
const waitWords = (link: ReviewLinkDto): string | null =>
  link.waits === null
    ? null
    : `Waiting for room. ${link.waits} It starts by itself once there is room.`;

/** The three steps of a link being made, from `progress`; a failure turns the step it stopped at red. */
export function ShareBuilding({
  link,
  onStopped,
  onTryAgain,
}: {
  readonly link: ReviewLinkDto;
  readonly onStopped: () => void;
  readonly onTryAgain: () => void;
}) {
  const stop = useLinkAction();
  const now = useNow(1000);
  const failed = link.state === ReviewLinkState.Failed;
  // A failed link no longer reports where it was, so the last step seen stands.
  const [seen, setSeen] = useState<{ readonly at: ReviewLinkProgress; readonly since: number }>(
    () => ({ at: link.progress ?? ReviewLinkProgress.Copying, since: now }),
  );
  if (link.progress !== null && link.progress !== seen.at)
    setSeen({ at: link.progress, since: now });
  const steps = shareSteps(link.name, seen.at, failed);
  const seconds = Math.max(0, Math.round((now - seen.since) / 1000));
  return (
    <>
      <Subtitle link={link} />
      <Stack gap="xs">
        {steps.map((step) => (
          <Step
            key={step.progress}
            state={step.state}
            label={step.label}
            detail={
              step.state === ShareStepState.Running
                ? (waitWords(link) ??
                  `${String(seconds)} ${seconds === 1 ? 'second' : 'seconds'} so far`)
                : step.state === ShareStepState.Failed
                  ? (link.failure ?? 'It stopped.')
                  : null
            }
          />
        ))}
      </Stack>
      {failed ? null : (
        <Text size="xs" c="dimmed">
          Usually about a minute; the first start after a database change can take several. You can
          close this window: the link is in Settings › Remote Access when it&apos;s ready.
        </Text>
      )}
      {stop.isError ? (
        <Text size="xs" c="red">
          {stop.error.message}
        </Text>
      ) : null}
      <ModalActions>
        {failed ? (
          <>
            <Button variant="default" onClick={onStopped}>
              Done
            </Button>
            <Button onClick={onTryAgain}>Try Again</Button>
          </>
        ) : (
          <Button
            variant="default"
            loading={stop.isPending}
            onClick={() => {
              stop.mutate({ id: link.id, action: LinkAction.Revoke }, { onSuccess: onStopped });
            }}
          >
            Stop
          </Button>
        )}
      </ModalActions>
    </>
  );
}

/** What the dialog says of a link that has ended or broken while it was open. */
export function ShareGone({
  link,
  onDone,
  onStartOver,
  onBack,
}: {
  readonly link: ReviewLinkDto;
  readonly onDone: () => void;
  readonly onStartOver: () => void;
  readonly onBack: (() => void) | null;
}) {
  return (
    <>
      <Subtitle link={link} />
      <Text size="sm">
        {link.state === ReviewLinkState.Broken
          ? `This link stopped working: ${link.failure ?? 'its app went down.'} Start Over brings it back at the same address.`
          : 'This link was ended.'}
      </Text>
      <ModalActions>
        {onBack === null ? null : (
          <Button variant="subtle" onClick={onBack}>
            Back to snapshots
          </Button>
        )}
        {link.state === ReviewLinkState.Broken ? (
          <Button variant="default" onClick={onStartOver}>
            Start Over
          </Button>
        ) : null}
        <Button onClick={onDone}>Done</Button>
      </ModalActions>
    </>
  );
}

/** The day a link works until, with the time when that is within a day. */
function expiryText(expiresAt: string, now: number): string {
  const at = new Date(expiresAt);
  const day = at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return at.getTime() - now < 24 * 60 * 60 * 1000
    ? `${day}, ${at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    : day;
}

function Ok({ children }: { readonly children: ReactNode }) {
  return (
    <Group gap="xs">
      <ThemeIcon size={20} radius="xl" color="teal" variant="light">
        <IconCheck size={13} />
      </ThemeIcon>
      <Text size="sm" fw={500}>
        {children}
      </Text>
    </Group>
  );
}

/**
 * The address, read from the route and again at each change, so a replaced address shows the new one.
 * It is never kept: the query is dropped with the dialog.
 */
export function ShareReady({
  link,
  onDone,
  onStartOver,
  onBack,
}: {
  readonly onBack: (() => void) | null;
  readonly link: ReviewLinkDto;
  readonly onDone: () => void;
  readonly onStartOver: () => void;
}) {
  const address = useReviewLinkUrl(link.id);
  const now = useNow();
  const ended =
    Date.parse(link.expiresAt) <= now ||
    (address.error instanceof DaemonRequestError && address.error.status === 409);
  const url = address.data ?? null;
  // A Ready link with progress has its app coming up, after Start Over or a restart of 10db: its address stands.
  const starting = link.progress !== null;
  return (
    <>
      <Subtitle link={link} />
      {ended ? (
        <Text size="sm">This link was ended.</Text>
      ) : (
        <>
          {starting ? (
            <Group gap="xs">
              <Loader size={16} />
              <Text size="sm">
                {`${waitWords(link) ?? 'Its app is starting.'} The address stays the same.`}
              </Text>
            </Group>
          ) : url === null ? null : (
            <Ok>{`${link.name} can open it now.`}</Ok>
          )}
          <Group gap="xs" wrap="nowrap">
            <TextInput
              aria-label="Link address"
              value={url ?? ''}
              readOnly
              style={{ flex: 1 }}
              styles={{
                input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 12 },
              }}
            />
            <CopyButton value={url ?? ''}>
              {({ copied, copy }) => (
                <Button
                  disabled={url === null}
                  leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  onClick={copy}
                >
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
            </CopyButton>
          </Group>
          {address.isError ? (
            <Text size="xs" c="red">
              {address.error.message}
            </Text>
          ) : null}
          <Text size="sm" c="dimmed">
            {`Send it to ${link.name}. It works until ${expiryText(link.expiresAt, now)}, and their notes come to your Inbox. You can copy it again from Settings › Remote Access.`}
          </Text>
        </>
      )}
      <ModalActions>
        {onBack === null ? null : (
          <Button variant="subtle" onClick={onBack}>
            Back to snapshots
          </Button>
        )}
        {ended || starting ? null : (
          <Button variant="default" onClick={onStartOver}>
            Start Over
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
      </ModalActions>
    </>
  );
}
