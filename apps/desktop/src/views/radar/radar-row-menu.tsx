import {
  ResearchRunState,
  TopicState,
  type ResearchRunDto,
  type ResearchTopicDto,
} from '@10db/contracts';
import { ActionIcon, Menu } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useArchiveRun } from '../../daemon/radar-queries';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { useDeleteTopic, useRunTopic, useSetTopicPaused } from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { HINTED_MENU_WIDTH, MenuItemText } from '../../shell/menu-item-text';
import { RenameRunModal } from './rename-run-modal';
import { runLabel } from './run-label';
import { topicName } from './topic-words';
import { useRunAgain } from './use-run-again';
import classes from './radar-panel.module.css';

/** A row's ⋯: drawn over the row's end, shown while the row is hovered or focused, or while its menu is open. */
function RowMenu({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    // The slot, not the button, is placed over the row, so Mantine's own button position can't undo it.
    <span className={classes['menu']} data-open={open || undefined}>
      <Menu
        position="bottom-end"
        withinPortal
        opened={open}
        onChange={setOpen}
        width={HINTED_MENU_WIDTH}
      >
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

/** A failed action from a row's ⋯ says so, since the row has nowhere to show it. */
function failed(title: string): (error: Error) => void {
  return (error) => {
    notifications.show({ color: 'red', title, message: error.message });
  };
}

export const ARCHIVE_HINT =
  'Hides it from the rail and Home. Its findings, and any tasks or decisions made from them, stay.';

/** A run that has ended, which is the only kind that can be archived. */
const settled = (run: ResearchRunDto): boolean =>
  run.state !== ResearchRunState.Queued && run.state !== ResearchRunState.Running;

/** A one-off check's ⋯: Run Again, and Check This Regularly (a topic drafted from it). */
export function RunRowMenu({
  run,
  onPicked,
}: {
  readonly run: ResearchRunDto;
  /** Before it goes to another page: the rail's sheet closes. */
  readonly onPicked: () => void;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const archive = useArchiveRun(run.id);
  const topicNames = useTopicNames();
  const [renaming, setRenaming] = useState(false);
  const again = useRunAgain(run, (next) => {
    onPicked();
    void navigate({ to: '/radar/runs/$runId', params: { runId: next.id } });
  });
  // Run Again's failure has nowhere to show on the row, so it says so in a notification.
  useEffect(() => {
    if (again.error !== null)
      notifications.show({ color: 'red', title: 'Couldn’t run it again', message: again.error });
  }, [again.error]);
  return (
    <>
      <RowMenu label="Report actions">
        <Menu.Item
          onClick={() => {
            setRenaming(true);
          }}
        >
          <MenuItemText label="Rename" hint="Gives the report a name of your own." />
        </Menu.Item>
        <Menu.Item disabled={again.pending} onClick={again.start}>
          <MenuItemText
            label="Run Again"
            hint="Checks the same thing now and files a new report."
          />
        </Menu.Item>
        {run.topicId === null ? (
          <Menu.Item
            onClick={() => {
              onPicked();
              void navigate({ to: '/radar/topics/new', search: { from: run.id } });
            }}
          >
            <MenuItemText
              label="Check This Regularly"
              hint="Makes a topic from this check, so Radar repeats it on a schedule and reports only what changed."
            />
          </Menu.Item>
        ) : null}
        {run.topicId === null && settled(run) ? (
          <Menu.Item
            disabled={archive.isPending}
            onClick={() => {
              archive.mutate(true, {
                // Archiving the report that is open sends the page Home, as its own ⋯ does.
                onSuccess: () => {
                  if (router.state.location.pathname !== `/radar/runs/${run.id}`) return;
                  onPicked();
                  void navigate({ to: '/radar' });
                },
                onError: failed('Couldn’t archive the report'),
              });
            }}
          >
            <MenuItemText label="Archive" hint={ARCHIVE_HINT} />
          </Menu.Item>
        ) : null}
      </RowMenu>
      {renaming ? (
        <RenameRunModal
          run={run}
          current={runLabel(run, topicNames)}
          onClose={() => {
            setRenaming(false);
          }}
        />
      ) : null}
    </>
  );
}

/** A topic's ⋯: Run Now and Pause or Resume once saved, then Delete Topic (Discard Draft for a draft). */
export function TopicRowMenu({
  topic,
  selected,
  onPicked,
}: {
  readonly topic: ResearchTopicDto;
  /** The topic is open, so deleting it goes back to Home. */
  readonly selected: boolean;
  readonly onPicked: () => void;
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
                  onError: failed('Couldn’t run the topic'),
                  onSuccess: (started) => {
                    onPicked();
                    void navigate({ to: '/radar/runs/$runId', params: { runId: started.id } });
                  },
                });
              }}
            >
              <MenuItemText
                label="Run Now"
                hint="Checks now instead of waiting for the next scheduled run."
              />
            </Menu.Item>
            <Menu.Item
              disabled={paused.isPending}
              onClick={() => {
                paused.mutate(!isPaused, {
                  onError: failed(
                    isPaused ? 'Couldn’t resume the topic' : 'Couldn’t pause the topic',
                  ),
                });
              }}
            >
              {isPaused ? (
                <MenuItemText label="Resume" hint="Starts the scheduled runs again." />
              ) : (
                <MenuItemText
                  label="Pause"
                  hint="Stops the scheduled runs until you resume them."
                />
              )}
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
          {draft ? (
            <MenuItemText label="Discard Draft" hint="Removes this unsaved topic." />
          ) : (
            <MenuItemText
              label="Delete Topic"
              hint="Stops it running. Its reports and anything made from them stay."
            />
          )}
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
              if (selected) {
                onPicked();
                void navigate({ to: '/radar' });
              }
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
