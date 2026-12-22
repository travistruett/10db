import {
  InboxListState,
  type InboxItemDto,
  type ProjectId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import {
  Anchor,
  Avatar,
  Badge,
  Group,
  Paper,
  Stack,
  Table,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { ProjectTile } from '../../shell/project-tile';
import { RaisedPanel } from '../../shell/raised-panel';
import { InboxRowItem, type OpenRow } from '../inbox/inbox-row-item';
import { joinNames } from '../inbox/route-line';
import classes from './factory-overview.module.css';
import { lastMoment } from './live-groups';
import { shortAgo } from './short-ago';

/** How many decisions show before the rest are a link to the Inbox, so the projects stay in sight. */
const SHOWN = 6;

/** A run waiting on a question someone other than the builder holds, with the card that asks it. */
export interface WaitingRun {
  readonly run: WorkstreamSummaryDto;
  readonly card: InboxItemDto | undefined;
}

/**
 * What needs the builder: the Inbox's own rows, in its order, each opening its card there. Factory asks nothing
 * of its own, so the two never disagree. Draws nothing while nothing waits.
 */
export function NeedsYouPanel({
  rows,
  now,
  onOpen,
  onOpenInbox,
}: {
  readonly rows: readonly OpenRow[];
  readonly now: number;
  /** Opens the row's card. */
  readonly onOpen: (row: OpenRow) => void;
  readonly onOpenInbox: () => void;
}) {
  if (rows.length === 0) return null;
  const more = rows.length - SHOWN;
  return (
    <Stack component="section" aria-labelledby="factory-needs-you" gap={12}>
      <Title id="factory-needs-you" order={2} fz={14} fw={600} c="bright">
        Needs you
      </Title>
      <RaisedPanel>
        {rows.slice(0, SHOWN).map((row) => (
          <UnstyledButton
            key={row.element}
            className={classes['decision']}
            onClick={() => {
              onOpen(row);
            }}
          >
            <div className={classes['decisionWords']}>
              <InboxRowItem row={row} state={InboxListState.Open} now={now} failure={null} />
            </div>
            <IconChevronRight size={14} stroke={1.5} aria-hidden className={classes['goTo']} />
          </UnstyledButton>
        ))}
      </RaisedPanel>
      {more > 0 ? (
        <Anchor component="button" type="button" size="xs" ta="start" onClick={onOpenInbox}>
          {`${String(more)} more in the Inbox`}
        </Anchor>
      ) : null}
    </Stack>
  );
}

/** Questions out with other people, each named by its person and its own words: nothing here waits on the builder. */
export function WaitingOnOthersPanel({
  waiting,
  now,
  nameOf,
  onOpen,
}: {
  readonly waiting: readonly WaitingRun[];
  readonly now: number;
  readonly nameOf: (id: ProjectId) => string;
  readonly onOpen: (ws: WorkstreamSummaryDto) => void;
}) {
  if (waiting.length === 0) return null;
  return (
    <Stack component="section" aria-labelledby="factory-waiting-on-others" gap={12}>
      <Group gap={8} align="baseline">
        <Title id="factory-waiting-on-others" order={2} fz={14} fw={600} c="bright">
          Waiting on others
        </Title>
        <Text size="xs" c="dimmed">
          nothing for you to do until they answer
        </Text>
      </Group>
      {/* Flush to the border and clipped to it, so a hovered row's fill follows the card's corners. */}
      <Paper radius="md" withBorder bg="transparent" style={{ overflow: 'hidden' }}>
        <Table verticalSpacing={14} horizontalSpacing="md" layout="fixed">
          <Table.Tbody>
            {waiting.map(({ run, card }) => {
              const names = run.waitingOn?.names ?? [];
              return (
                <Table.Tr
                  key={run.id}
                  className={classes['needRow']}
                  onClick={(event) => {
                    // The title is a button of its own, for the keyboard.
                    if (event.target instanceof Element && event.target.closest('button')) return;
                    onOpen(run);
                  }}
                >
                  <Table.Td w={120} style={{ verticalAlign: 'top' }}>
                    <Badge
                      size="xs"
                      variant="light"
                      color="gray"
                      maw="100%"
                      mt={3}
                      tt="none"
                      leftSection={
                        <Avatar size={12} radius="xl" color="gray" name={names[0] ?? '?'} />
                      }
                    >
                      {joinNames(names)}
                    </Badge>
                  </Table.Td>
                  <Table.Td style={{ maxWidth: 0 }}>
                    <UnstyledButton
                      onClick={() => {
                        onOpen(run);
                      }}
                      maw="100%"
                      display="block"
                    >
                      <Text size="sm" fw={500} c="bright" truncate>
                        {card?.title ?? 'A question about this task'}
                      </Text>
                    </UnstyledButton>
                    <Text size="xs" c="dimmed" truncate mt={2}>
                      {run.taskTitle}
                    </Text>
                  </Table.Td>
                  <Table.Td w={160}>
                    <Group gap={6} wrap="nowrap">
                      <ProjectTile
                        name={nameOf(run.projectId)}
                        projectId={run.projectId}
                        size={14}
                      />
                      <Text size="xs" truncate>
                        {nameOf(run.projectId)}
                      </Text>
                    </Group>
                  </Table.Td>
                  <Table.Td w={84} ta="right">
                    <Text
                      size="xs"
                      c="dimmed"
                      style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                    >
                      {shortAgo(lastMoment(run), now)}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Paper>
    </Stack>
  );
}
