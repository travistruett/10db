import { ReviewLinkState, type ReviewLinkId } from '@10db/contracts';
import { Button, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import {
  LinkAction,
  useLinkAction,
  useReviewLink,
  useReviewLinks,
  useShareCheck,
} from '../../daemon/review-link-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ReviewLinksSetup } from '../settings/review-links-setup';
import { useNow } from '../../shell/relative';
import { snapshotLabel } from './review-snapshot';
import { ShareForm, type ShareTarget } from './share-form';
import { ShareBuilding, ShareGone, ShareReady } from './share-progress';
import { START_OVER_ASK } from './start-over-ask';
import { ModalActions } from '../../shell/modal-actions';

/**
 * Share for Review: the form, the three steps while the link's app comes up, and the address once it is Ready,
 * with Start Over. A link of the page that is still being made opens straight on its steps. The dialog follows the link by
 * `review_link.changed`; closing it stops nothing.
 */
export function ShareForReview({
  target,
  onClose,
}: {
  readonly target: ShareTarget;
  readonly onClose: () => void;
}) {
  const check = useShareCheck(target.taskId);
  // The link this dialog made or follows; 'form' is Try Again after a failure.
  const [own, setOwn] = useState<ReviewLinkId | 'form' | null>(null);
  // The page's building link, kept once seen: it stops being the page's building link when it turns Ready, and
  // the dialog must stay on it then.
  const [building, setBuilding] = useState<ReviewLinkId | null>(null);
  const current = check.data?.building ?? null;
  if (current !== null && building !== current) setBuilding(current);
  const followed = own === 'form' ? null : (own ?? building);
  // Drawn beside the dialog, not inside it: Escape then closes only this one.
  const [startingOver, setStartingOver] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const act = useLinkAction();
  const askStartOver = () => {
    act.reset();
    setStartingOver(true);
  };
  const found = useReviewLink(followed);
  const link = followed === null ? null : (found.data ?? null);
  const back =
    own !== null && building === null
      ? () => {
          setOwn(null);
        }
      : null;
  const form = (
    <ShareForm
      target={target}
      check={check.data ?? null}
      checkError={check.isError ? check.error.message : null}
      onMade={setOwn}
      onSetUp={() => {
        setSettingUp(true);
      }}
      onClose={onClose}
    />
  );
  return (
    <>
      <Modal
        opened
        closeOnEscape={!startingOver && !settingUp}
        onClose={onClose}
        title="Share for Review"
        size={520}
        centered
      >
        <Stack gap="md">
          {followed === null && own === null ? (
            <SnapshotChooser target={target} onChoose={setOwn} form={form} />
          ) : followed === null ? (
            form
          ) : link === null ? (
            found.isError ? (
              <Text size="sm" c="red">
                {found.error.message}
              </Text>
            ) : (
              <Loader size="sm" />
            )
          ) : link.state === ReviewLinkState.Creating || link.state === ReviewLinkState.Failed ? (
            <ShareBuilding
              link={link}
              onStopped={onClose}
              onTryAgain={() => {
                setOwn('form');
              }}
            />
          ) : link.state === ReviewLinkState.Ready ? (
            <ShareReady link={link} onDone={onClose} onStartOver={askStartOver} onBack={back} />
          ) : (
            <ShareGone link={link} onDone={onClose} onStartOver={askStartOver} onBack={back} />
          )}
        </Stack>
      </Modal>
      <ConfirmModal
        opened={startingOver && link !== null}
        title={START_OVER_ASK.title}
        confirmLabel={START_OVER_ASK.confirm}
        destructive
        loading={act.isPending}
        error={act.isError ? act.error.message : null}
        onCancel={() => {
          setStartingOver(false);
        }}
        onConfirm={() => {
          if (link !== null)
            act.mutate(
              { id: link.id, action: LinkAction.StartOver },
              {
                onSuccess: () => {
                  setStartingOver(false);
                },
              },
            );
        }}
      >
        {link === null ? '' : START_OVER_ASK.words(link.name)}
      </ConfirmModal>
      <ReviewLinksSetup
        opened={settingUp}
        onClose={() => {
          setSettingUp(false);
        }}
      />
    </>
  );
}

/** Remote copy never chooses a recipient or assumes the latest edits were included. */
function SnapshotChooser({
  target,
  onChoose,
  form,
}: {
  readonly target: ShareTarget;
  readonly onChoose: (id: ReviewLinkId | 'form') => void;
  readonly form: ReactNode;
}) {
  const links = useReviewLinks();
  const now = useNow();
  const snapshots = (links.data ?? [])
    .filter(
      (link) =>
        link.projectId === target.projectId &&
        link.passId === target.passId &&
        link.taskId === target.taskId &&
        (link.state === ReviewLinkState.Ready || link.state === ReviewLinkState.Broken) &&
        Date.parse(link.expiresAt) > now,
    )
    .reverse();

  if (links.isPending) return <Loader size="sm" />;
  if (snapshots.length === 0) return form;
  return (
    <>
      <Text size="sm">Choose a snapshot of {target.pageLabel} or share your latest changes.</Text>
      {snapshots.map((snapshot) => (
        <Group key={snapshot.id} justify="space-between" wrap="nowrap">
          <Stack gap={2} miw={0} style={{ overflowWrap: 'anywhere' }}>
            <Text size="sm" fw={500}>
              {snapshot.name} · {snapshot.route}
            </Text>
            <Text size="xs" c="dimmed">
              {snapshotLabel(snapshot)}
            </Text>
            {snapshot.state === ReviewLinkState.Broken ? (
              <Text size="xs" c="red">
                Stopped working
              </Text>
            ) : null}
          </Stack>
          <Button
            variant="default"
            size="xs"
            style={{ flexShrink: 0 }}
            onClick={() => {
              onChoose(snapshot.id);
            }}
          >
            View link
          </Button>
        </Group>
      ))}
      <ModalActions>
        <Button
          onClick={() => {
            onChoose('form');
          }}
        >
          New snapshot
        </Button>
      </ModalActions>
    </>
  );
}
