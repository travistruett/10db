import type { ProjectViewDto, ResearchFindingDto, ResearchRunDto, TaskId } from '@10db/contracts';
import { ActionIcon, Box, Group, Stack, Text, Title, Tooltip } from '@mantine/core';
import { useHotkeys } from '@mantine/hooks';
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react';
import { Markdown } from '../../conversation';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { useDiscussFinding } from '../../daemon/radar-queries';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { useDiscussionHidden } from './discussion-hidden';
import { DiscussionAsk, DiscussionSplit, DiscussionThread, useDiscussionChat } from './discussion';
import { FindingActions } from './finding-actions';
import { FindingBody } from './finding-body';
import { TagBadge } from './finding-list';
import { OutcomeLine } from './finding-outcome';
import { readProjects, suggestedProject } from './finding-projects';
import { tagOf, type ReportItem } from './report-items';
import { SET_ASIDE_LABELS, findingMeta, isFolded } from './run-words';

/** The ask box under a finding: its first question makes the discussion, which the finding's own project hosts. */
function FindingAsk({
  finding,
  run,
  projects,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
}) {
  const discuss = useDiscussFinding(finding.id);
  const chat = useDiscussionChat(finding.chatId);
  const suggested = suggestedProject(finding, readProjects(run, projects));
  return (
    <DiscussionAsk
      about={{ kind: 'finding', id: finding.id }}
      chat={chat}
      scope={{ projectId: suggested?.id ?? run.projectIds[0] ?? null, accountId: null }}
      start={async (project) => {
        const { finding: discussed } = await discuss.mutateAsync(project ?? suggested?.id ?? null);
        if (discussed.chatId === null) throw new Error('The discussion could not be started.');
        return discussed.chatId;
      }}
    />
  );
}

/** The drawer asks for the most room a drawer takes, so the four boxes sit two by two. */
const WIDTH_PX = 760;

/** "Where it touches acme-web", or "Where it touches your projects" when the run read several. */
function touchesLabel(run: ResearchRunDto, projects: readonly ProjectViewDto[]): string {
  const read = readProjects(run, projects);
  const [only] = read;
  return read.length === 1 && only !== undefined
    ? `Where it touches ${only.name}`
    : 'Where it touches your projects';
}

/** The "for acme-web" part of the meta line: only when the run read several projects. */
function forProject(
  finding: ResearchFindingDto,
  run: ResearchRunDto,
  projects: readonly ProjectViewDto[],
): string | null {
  const read = readProjects(run, projects);
  if (read.length <= 1) return null;
  return suggestedProject(finding, read)?.name ?? null;
}

/** A filtered item, read only: what the run read, why it left it out, and its note. */
function AsideBody({ item }: { readonly item: Extract<ReportItem, { kind: 'aside' }> }) {
  return (
    <Stack gap="lg" pt="xs">
      <Stack gap={4}>
        <Title order={2} fz={18} fw={600} lh={1.35} c="var(--mantine-color-bright)">
          {item.entry.title}
        </Title>
        <Text fz={12} c="dimmed">
          {SET_ASIDE_LABELS[item.entry.reason]}
        </Text>
      </Stack>
      {item.entry.note === '' ? null : (
        <Box fz={14}>
          <Markdown text={item.entry.note} />
        </Box>
      )}
    </Stack>
  );
}

/**
 * One item at a time, in a wide drawer beside the report: its tag and place in the list on the top edge with
 * arrows (and J and K) to the next and previous, then its title and argument and, pinned to the bottom, the
 * ways a finding ends. A decided finding's bottom says what it became; a filtered item has nothing to decide.
 */
export function FindingDrawer({
  run,
  projects,
  items,
  openId,
  onOpen,
  onOpenTask,
  onOpenRecord,
}: {
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  /** As the list shows them, filter and all. */
  readonly items: readonly ReportItem[];
  readonly openId: string | null;
  /** Another finding, or null to close. */
  readonly onOpen: (id: string | null) => void;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const index = items.findIndex((item) => item.id === openId);
  const item = index === -1 ? undefined : items[index];
  const finding = item?.kind === 'finding' ? item.finding : undefined;
  const previous = index > 0 ? items[index - 1] : undefined;
  const next = index !== -1 && index < items.length - 1 ? items[index + 1] : undefined;
  // J and K step through the list, but never under a dialog the drawer opened: its text belongs to this finding.
  const step = (to: ReportItem | undefined): void => {
    if (to === undefined || document.querySelector('[role="dialog"][aria-modal="true"]') !== null)
      return;
    onOpen(to.id);
  };
  useHotkeys(
    item === undefined
      ? []
      : [
          [
            'j',
            () => {
              step(next);
            },
          ],
          [
            'k',
            () => {
              step(previous);
            },
          ],
        ],
  );
  const decided = finding !== undefined && isFolded(finding.state);
  const chat = useDiscussionChat(finding?.chatId ?? null);
  const [hiddenDiscussion] = useDiscussionHidden(chat?.id ?? null);
  const content =
    finding === undefined ? null : (
      <Stack gap="lg" pt="xs">
        <Stack gap={4}>
          <Title order={2} fz={18} fw={600} lh={1.35} c="var(--mantine-color-bright)">
            {finding.title}
          </Title>
          <Text fz={12} c="dimmed">
            {findingMeta(finding, forProject(finding, run, projects))}
          </Text>
        </Stack>
        <FindingBody
          finding={finding}
          touchesLabel={touchesLabel(run, projects)}
          onOpenRecord={onOpenRecord}
        />
      </Stack>
    );
  return (
    <SurfaceDrawer
      opened={item !== undefined}
      onClose={() => {
        onOpen(null);
      }}
      label="Finding"
      closeLabel="Close Finding"
      widthPx={WIDTH_PX}
      fill={chat !== null}
      closeOnClickOutside
      {...(item === undefined ? {} : { showing: item.id })}
      title={
        item === undefined ? undefined : (
          <Group gap="sm" wrap="nowrap">
            <TagBadge tag={tagOf(item)} />
            <Text size="xs" c="dimmed">
              {`${String(index + 1)} of ${String(items.length)}`}
            </Text>
          </Group>
        )
      }
      actions={
        <Group gap={2} wrap="nowrap">
          <Tooltip label="Previous finding · K" openDelay={500}>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label="Previous finding"
              disabled={previous === undefined}
              // A step with nowhere to go fades rather than taking the disabled fill.
              style={{ background: 'transparent' }}
              onClick={() => {
                if (previous !== undefined) onOpen(previous.id);
              }}
            >
              <IconChevronUp size={16} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Next finding · J" openDelay={500}>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label="Next finding"
              disabled={next === undefined}
              // A step with nowhere to go fades rather than taking the disabled fill.
              style={{ background: 'transparent' }}
              onClick={() => {
                if (next !== undefined) onOpen(next.id);
              }}
            >
              <IconChevronDown size={16} stroke={1.5} />
            </ActionIcon>
          </Tooltip>
        </Group>
      }
      {...(finding === undefined
        ? {}
        : {
            footer: decided ? (
              <OutcomeLine
                finding={finding}
                run={run}
                projects={projects}
                showTitle={false}
                onOpenTask={onOpenTask}
                onOpenRecord={onOpenRecord}
              />
            ) : (
              // Keyed by finding, so a dialog, its text and a refusal never carry to the next one.
              <FindingActions
                key={finding.id}
                finding={finding}
                run={run}
                projects={projects}
                ask={<FindingAsk finding={finding} run={run} projects={projects} />}
              />
            ),
          })}
    >
      {item?.kind === 'aside' ? <AsideBody item={item} /> : null}
      {finding === undefined ? null : chat === null || hiddenDiscussion ? (
        content
      ) : (
        <DiscussionSplit item={content} thread={<DiscussionThread chat={chat} />} />
      )}
    </SurfaceDrawer>
  );
}
