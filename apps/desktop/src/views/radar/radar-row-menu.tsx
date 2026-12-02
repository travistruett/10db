import { TopicState, type ResearchRunDto, type ResearchTopicDto } from '@10db/contracts';
import { ActionIcon, Menu } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useDeleteTopic, useRunTopic, useSetTopicPaused } from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { topicName } from './topic-words';
import { useRunAgain } from './use-run-again';
import classes from './radar-panel.module.css';

/** A row's ⋯: drawn over the row's end, shown while the row is hovered or focused, or while its menu is open. */
function RowMenu({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    // The slot, not the button, is placed over the row, so Mantine's own button position can't undo it.
    <span className={classes['menu']} data-open={open || undefined}>
      <Menu position="bottom-end" withinPortal opened={open} onChange={setOpen}>
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size={22} aria-label={label}>
            <IconDots size={14} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>{children}</Menu.Dropdown>
      </Menu>
    </span>
  );
}

/** A one-off check's ⋯: Run Again, and Check This Regularly (a topic drafted from it). */
export function RunRowMenu({ run }: { readonly run: ResearchRunDto }) {
  const navigate = useNavigate();
  const again = useRunAgain(run, (next) => {
    void navigate({ to: '/radar/runs/$runId', params: { runId: next.id } });
  });
  return (
    <RowMenu label="Report actions">
      <Menu.Item disabled={again.pending} onClick={again.start}>
        Run Again
      </Menu.Item>
      {run.topicId === null ? (
        <Menu.Item
          onClick={() => {
            void navigate({ to: '/radar/topics/new', search: { from: run.id } });
          }}
        >
          Check This Regularly
        </Menu.Item>
      ) : null}
    </RowMenu>
  );
}

/** A topic's ⋯: Run Now and Pause or Resume once saved, then Delete Topic (Discard Draft for a draft). */
export function TopicRowMenu({
  topic,
  selected,
}: {
  readonly topic: ResearchTopicDto;
  /** The topic is open, so deleting it goes back to Home. */
  readonly selected: boolean;
}) {
  const navigate = useNavigate();
  const run = useRunTopic(topic.id);
  const paused = useSetTopicPaused(topic.id);
  const remove = useDeleteTopic(topic.id);
  const [deleting, setDeleting] = useState(false);
  const draft = topic.state === TopicState.Draft;
  const isPaused = topic.state === TopicState.Paused;
  return (
    <>
      <RowMenu label="Topic actions">
        {draft ? null : (
          <>
            <Menu.Item
              disabled={run.isPending}
              onClick={() => {
                run.mutate(undefined, {
                  onSuccess: (started) => {
                    void navigate({ to: '/radar/runs/$runId', params: { runId: started.id } });
                  },
                });
              }}
            >
              Run Now
            </Menu.Item>
            <Menu.Item
              disabled={paused.isPending}
              onClick={() => {
                paused.mutate(!isPaused);
              }}
            >
              {isPaused ? 'Resume' : 'Pause'}
            </Menu.Item>
            <Menu.Divider />
          </>
        )}
        <Menu.Item
          color="red"
          onClick={() => {
            setDeleting(true);
          }}
        >
          {draft ? 'Discard Draft' : 'Delete Topic'}
        </Menu.Item>
      </RowMenu>
      <ConfirmModal
        opened={deleting}
        title={draft ? 'Discard this draft?' : 'Delete this topic?'}
        confirmLabel={draft ? 'Discard Draft' : 'Delete Topic'}
        destructive
        loading={remove.isPending}
        error={remove.error?.message ?? null}
        onCancel={() => {
          setDeleting(false);
        }}
        onConfirm={() => {
          remove.mutate(undefined, {
            onSuccess: () => {
              setDeleting(false);
              if (selected) void navigate({ to: '/radar' });
            },
          });
        }}
      >
        {draft
          ? `Discard “${topicName(topic)}”? Nothing was scheduled.`
          : `Delete “${topicName(topic)}”? It stops running. Tasks, decisions and principles made from its findings stay.`}
      </ConfirmModal>
    </>
  );
}
