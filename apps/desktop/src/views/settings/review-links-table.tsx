import {
  extendedExpiry,
  InboxKind,
  ReviewLinkState,
  type ReviewLinkDto,
  type ReviewLinkId,
} from '@10db/contracts';
import { ActionIcon, Anchor, Button, Group, Menu, Paper, Stack, Table, Text } from '@mantine/core';
import { IconDots } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useDaemon } from '../../daemon/provider';
import { useProjects } from '../../daemon/queries';
import {
  LinkAction,
  readLinkUrl,
  useLinkAction,
  useReviewLinks,
  useRevokeAll,
} from '../../daemon/review-link-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { StackingTable } from '../../shell/record-table';
import { fromNow, useNow } from '../../shell/relative';
import { snapshotLabel } from '../workbench/review-snapshot';
import { START_OVER_ASK } from '../workbench/start-over-ask';
import { MenuAction } from '../workbench/menu-action';
import { ConnectionStatus, ConnectionTone } from './connection-status';

/**
 * A link ended on this Mac stays until the router has been told; one it has been told of leaves. A failed link
 * is not listed: the dialog showed its failure.
 */
function listed(link: ReviewLinkDto): boolean {
  if (link.state === ReviewLinkState.Failed) return false;
  return link.state !== ReviewLinkState.Ended || link.routerToldAt === null;
}

/** Under this the columns would be cut off, so the table scrolls sideways, and on the phone its rows are cards. */
const LINKS_MIN_WIDTH = 600;

/** What End All ends: the links still serving or being made. */
function endable(link: ReviewLinkDto): boolean {
  return link.state !== ReviewLinkState.Ended;
}

function stateOf(link: ReviewLinkDto): { readonly tone: ConnectionTone; readonly line: string } {
  switch (link.state) {
    case ReviewLinkState.Creating:
      return { tone: ConnectionTone.Off, line: 'Starting' };
    case ReviewLinkState.Ready:
      return link.progress === null
        ? { tone: ConnectionTone.Works, line: 'Ready' }
        : { tone: ConnectionTone.Off, line: 'Starting again' };
    case ReviewLinkState.Broken:
      return { tone: ConnectionTone.NeedsYou, line: `Broken: ${link.failure ?? 'it stopped'}` };
    case ReviewLinkState.Failed:
      return { tone: ConnectionTone.NeedsYou, line: `Failed: ${link.failure ?? 'it stopped'}` };
    case ReviewLinkState.Ended:
      return { tone: ConnectionTone.Off, line: 'Ended on this Mac; the router will be told' };
  }
}

/** What an action on a link asks first, or null for one that just runs. */
const ASKS = {
  [LinkAction.NewLink]: {
    title: 'Replace address?',
    confirm: 'Replace address',
    words: (name: string) =>
      `${name}'s old address stops working immediately. The new address opens the same snapshot. Share again from the Workbench to include edits.`,
  },
  [LinkAction.StartOver]: START_OVER_ASK,
  [LinkAction.Revoke]: {
    title: 'Revoke Link?',
    confirm: 'Revoke',
    words: (name: string) => `${name}'s link ends now. Notes already sent still arrive.`,
  },
} as const;

interface Asking {
  readonly link: ReviewLinkDto;
  readonly action: keyof typeof ASKS;
}

/** What a row says of the last thing done to it. */
interface RowNote {
  readonly id: ReviewLinkId;
  readonly text: string;
  readonly failed: boolean;
}

function LinkMenu({
  link,
  now,
  onCopy,
  onAct,
  onAsk,
}: {
  readonly link: ReviewLinkDto;
  readonly now: number;
  readonly onCopy: () => void;
  readonly onAct: (action: LinkAction) => void;
  readonly onAsk: (action: Asking['action']) => void;
}) {
  const longest =
    new Date(extendedExpiry(link, new Date(now))).getTime() === new Date(link.expiresAt).getTime();
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Link actions">
          <IconDots size={16} stroke={1.5} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <MenuAction label="Copy Link" byline="The address to send again." onClick={onCopy} />
        <MenuAction
          label="Replace address"
          byline="Same snapshot. The old address stops working."
          onClick={() => {
            onAsk(LinkAction.NewLink);
          }}
        />
        <MenuAction
          label="Start Over"
          byline={
            link.state === ReviewLinkState.Creating || link.progress !== null
              ? 'It is still starting.'
              : 'A fresh copy with fresh data, at the same address.'
          }
          disabled={link.state === ReviewLinkState.Creating || link.progress !== null}
          onClick={() => {
            onAsk(LinkAction.StartOver);
          }}
        />
        <MenuAction
          label="Extend 7 Days"
          byline={longest ? 'Already at its longest' : 'From today, up to 30 days in all.'}
          disabled={longest}
          onClick={() => {
            onAct(LinkAction.Extend);
          }}
        />
        <MenuAction
          label="End Sessions"
          byline="The reviewer signs in again."
          onClick={() => {
            onAct(LinkAction.EndSessions);
          }}
        />
        <Menu.Divider />
        <MenuAction
          label="Revoke"
          byline="The link ends now; notes already sent still arrive."
          color="red"
          onClick={() => {
            onAsk(LinkAction.Revoke);
          }}
        />
      </Menu.Dropdown>
    </Menu>
  );
}

/**
 * Settings › Remote Access › Links: every link this Mac has made, with its state, its notes and what the
 * builder can do to it. An ended link leaves once the router has been told. A 502 from an action shows the
 * daemon's sentence in the row.
 */
export function ReviewLinksTable() {
  const { client } = useDaemon();
  const links = useReviewLinks();
  const projects = useProjects().data;
  const act = useLinkAction();
  const endAll = useRevokeAll();
  const now = useNow();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [ending, setEnding] = useState(false);
  const [note, setNote] = useState<RowNote | null>(null);
  const rows = (links.data ?? []).filter(listed);
  const endableCount = rows.filter(endable).length;
  const run = (link: ReviewLinkDto, action: LinkAction, done: () => void = () => undefined) => {
    setNote(null);
    act.mutate(
      { id: link.id, action },
      {
        onSuccess: done,
        onError: (error) => {
          setNote({ id: link.id, text: error.message, failed: true });
          done();
        },
      },
    );
  };
  const copy = async (link: ReviewLinkDto) => {
    setNote(null);
    try {
      // Read for the copy and let go: the address is held nowhere.
      // The item holds a promise, so the write starts inside the click; WebKit refuses one made after an await.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': readLinkUrl(client, link.id).then(
            (u) => new Blob([u], { type: 'text/plain' }),
          ),
        }),
      ]);
      setNote({ id: link.id, text: 'Link copied', failed: false });
    } catch (error) {
      setNote({
        id: link.id,
        text: error instanceof Error ? error.message : String(error),
        failed: true,
      });
    }
  };
  const ask = asking === null ? null : ASKS[asking.action];
  return (
    <Stack gap="xs" role="group" aria-label="Links">
      <Group justify="space-between">
        <Text fw={600}>Links</Text>
        {endableCount === 0 ? null : (
          <Button
            variant="light"
            size="xs"
            color="red"
            onClick={() => {
              setEnding(true);
            }}
          >
            End All
          </Button>
        )}
      </Group>
      {links.isError ? (
        <Text size="sm" c="red">
          {links.error.message}
        </Text>
      ) : null}
      <Paper withBorder radius="md">
        {rows.length === 0 ? (
          <Text size="sm" c="dimmed" p="md">
            No links yet. Share a page from the Workbench: Mark Up Page's menu ends with Share for
            Review.
          </Text>
        ) : (
          <StackingTable minWidth={LINKS_MIN_WIDTH}>
            <Table verticalSpacing="sm" horizontalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Reviewer</Table.Th>
                  <Table.Th>Page</Table.Th>
                  <Table.Th>State</Table.Th>
                  <Table.Th>Notes</Table.Th>
                  <Table.Th>Expires</Table.Th>
                  <Table.Th w={40} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((link) => {
                  const state = stateOf(link);
                  const mine = note?.id === link.id ? note : null;
                  const project = projects?.find((p) => p.id === link.projectId);
                  return (
                    <Table.Tr key={link.id}>
                      <Table.Td data-lead="">
                        <Text size="sm">{link.name}</Text>
                      </Table.Td>
                      <Table.Td data-label="Page">
                        <Text size="sm">{link.pageLabel}</Text>
                        <Text size="xs" c="dimmed">
                          {snapshotLabel(link)}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {`${project?.name ?? 'Project'} · ${link.route}`}
                        </Text>
                      </Table.Td>
                      <Table.Td maw={280} data-label="State">
                        <ConnectionStatus tone={state.tone} label={state.line} />
                        {mine === null ? null : (
                          <Text size="xs" c={mine.failed ? 'red' : 'dimmed'}>
                            {mine.text}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td data-label="Notes">
                        {link.openNotes === 0 ? (
                          <Text size="sm" c="dimmed">
                            None
                          </Text>
                        ) : (
                          <Anchor
                            size="sm"
                            renderRoot={(props) => (
                              <Link
                                {...props}
                                to="/inbox"
                                search={{ kind: InboxKind.Feedback, project: link.projectId }}
                              />
                            )}
                          >
                            {`${String(link.openNotes)} in the Inbox`}
                          </Anchor>
                        )}
                      </Table.Td>
                      <Table.Td data-label="Expires">
                        <Text size="sm">{fromNow(link.expiresAt, now)}</Text>
                      </Table.Td>
                      <Table.Td>
                        {link.state === ReviewLinkState.Ended ? null : (
                          <LinkMenu
                            link={link}
                            now={now}
                            onCopy={() => void copy(link)}
                            onAct={(action) => {
                              run(link, action);
                            }}
                            onAsk={(action) => {
                              setAsking({ link, action });
                            }}
                          />
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </StackingTable>
        )}
      </Paper>
      <ConfirmModal
        opened={asking !== null && ask !== null}
        title={ask?.title ?? ''}
        confirmLabel={ask?.confirm ?? ''}
        destructive
        loading={act.isPending}
        onCancel={() => {
          setAsking(null);
        }}
        onConfirm={() => {
          if (asking !== null)
            run(asking.link, asking.action, () => {
              setAsking(null);
            });
        }}
      >
        {asking === null || ask === null ? '' : ask.words(asking.link.name)}
      </ConfirmModal>
      <ConfirmModal
        opened={ending}
        title="End All Links?"
        confirmLabel="End All"
        destructive
        loading={endAll.isPending}
        error={endAll.isError ? endAll.error.message : null}
        onCancel={() => {
          setEnding(false);
        }}
        onConfirm={() => {
          endAll.mutate(undefined, {
            onSuccess: () => {
              setEnding(false);
            },
          });
        }}
      >
        {`${String(endableCount)} ${endableCount === 1 ? 'link stops' : 'links stop'} working at once. Notes already sent still arrive.`}
      </ConfirmModal>
    </Stack>
  );
}
