import {
  FindingState,
  KnowledgeItemKind,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
  type TaskId,
} from '@10db/contracts';
import { ActionIcon, Anchor, Group, Menu, Text, Tooltip } from '@mantine/core';
import {
  IconBan,
  IconBulb,
  IconChevronRight,
  IconDots,
  IconEye,
  IconLayoutKanban,
  IconCircleCheck,
  type Icon,
} from '@tabler/icons-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useReopenFinding } from '../../daemon/radar-queries';
import { useProvenance, type RecordRef } from '../../daemon/knowledge-queries';
import { PRINCIPLE_KIND_LABELS } from '../knowledge/knowledge-labels';
import { readProjects, suggestedProject } from './finding-projects';

/** A finding acted on this recently moves focus to its link, so the next step is one key away. */
const FRESH_MS = 5000;

/** What a finding became, in a few words, for a compact row's end. */
export function outcomeWords(state: FindingState): string {
  switch (state) {
    case FindingState.Tasked:
      return 'Task made';
    case FindingState.NotDoing:
      return 'Not now';
    case FindingState.Principled:
      return 'Principle';
    case FindingState.Decided:
      return 'Decided';
    case FindingState.Watching:
      return 'Watching';
    case FindingState.Done:
      return 'Already done';
    case FindingState.Open:
    case FindingState.Discussing:
      return '';
  }
}

interface Outcome {
  readonly icon: Icon;
  readonly words: string;
  readonly hint: string | null;
  readonly link: { readonly label: string; readonly open: () => void } | null;
}

/**
 * What the builder did with a finding: the icon, the outcome in words and the link to what it made. A decision
 * and a principle read their record for the reason and the kind, which the finding itself does not hold.
 */
function useOutcome(
  finding: ResearchFindingDto,
  project: ProjectViewDto | null,
  onOpenTask: (taskId: TaskId) => void,
  onOpenRecord: (record: RecordRef, label: string) => void,
): Outcome {
  const decision: RecordRef | null =
    finding.decisionId === null
      ? null
      : { kind: KnowledgeItemKind.Decision, id: finding.decisionId };
  const principle: RecordRef | null =
    finding.principleId === null
      ? null
      : { kind: KnowledgeItemKind.Principle, id: finding.principleId };
  const record = useProvenance(decision ?? principle).data;
  switch (finding.state) {
    case FindingState.Tasked: {
      const taskId = finding.taskId;
      return {
        icon: IconLayoutKanban,
        words: project === null ? 'Task made' : `Task made · in ${project.name}`,
        hint: null,
        link:
          taskId === null
            ? null
            : {
                label: 'Open Task',
                open: () => {
                  onOpenTask(taskId);
                },
              },
      };
    }
    case FindingState.Decided: {
      const choice = record?.decision?.choice;
      return {
        icon: IconCircleCheck,
        words: choice === undefined ? 'Decided' : `Decided · ${choice}`,
        hint: null,
        link:
          decision === null
            ? null
            : {
                label: 'Open Decision',
                open: () => {
                  onOpenRecord(decision, finding.title);
                },
              },
      };
    }
    case FindingState.NotDoing: {
      const reason = record?.decision?.rationale ?? '';
      return {
        icon: IconBan,
        words: reason === '' ? 'Not now' : `Not now · ${reason}`,
        hint: finding.reopenWhen === null ? null : `Raise again when ${finding.reopenWhen}`,
        link:
          decision === null
            ? null
            : {
                label: 'Open Decision',
                open: () => {
                  onOpenRecord(decision, finding.title);
                },
              },
      };
    }
    case FindingState.Principled: {
      const kind = record?.principle?.kind;
      return {
        icon: IconBulb,
        words:
          kind === undefined
            ? 'Kept as a principle'
            : `Kept as a principle (${PRINCIPLE_KIND_LABELS[kind]})`,
        hint: null,
        link:
          principle === null
            ? null
            : {
                label: 'Open Principle',
                open: () => {
                  onOpenRecord(principle, finding.title);
                },
              },
      };
    }
    case FindingState.Watching:
      return { icon: IconEye, words: 'Watching', hint: null, link: null };
    case FindingState.Done:
      return {
        icon: IconCircleCheck,
        words: 'Already done',
        hint: '10db saw the project has this version',
        link: null,
      };
    case FindingState.Open:
    case FindingState.Discussing:
      return { icon: IconCircleCheck, words: '', hint: null, link: null };
  }
}

/**
 * The line a finding becomes once acted on: a gray icon, the outcome in words, the title (dim) and a link to
 * what it made, then a menu holding Reopen Finding. `onToggle` adds a chevron that opens the argument again.
 */
export function OutcomeLine({
  finding,
  run,
  projects,
  open,
  onToggle,
  onOpenTask,
  onOpenRecord,
  showTitle = true,
  panelId,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
  readonly projects: readonly ProjectViewDto[];
  readonly open?: boolean;
  readonly onToggle?: () => void;
  readonly onOpenTask: (taskId: TaskId) => void;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
  readonly showTitle?: boolean;
  readonly panelId?: string;
}): ReactNode {
  const reopen = useReopenFinding(finding.id);
  const read = readProjects(run, projects);
  const outcome = useOutcome(finding, suggestedProject(finding, read), onOpenTask, onOpenRecord);
  const Glyph = outcome.icon;
  const link = useRef<HTMLButtonElement | null>(null);
  const linked = outcome.link !== null;
  const { actedAt } = finding;
  useEffect(() => {
    if (actedAt !== null && linked && Date.now() - Date.parse(actedAt) < FRESH_MS)
      link.current?.focus();
  }, [actedAt, linked]);
  const words = (
    <Text fz={13} lineClamp={1} style={{ flex: 'none', maxWidth: '55%' }}>
      {outcome.words}
    </Text>
  );
  return (
    <Group gap="sm" wrap="nowrap" mih={44} data-outcome={finding.state}>
      {onToggle === undefined ? null : (
        <ActionIcon
          variant="subtle"
          color="gray"
          size="sm"
          aria-expanded={open === true}
          {...(panelId === undefined ? {} : { 'aria-controls': panelId })}
          aria-label={open === true ? 'Hide the finding' : 'Show the finding'}
          onClick={onToggle}
        >
          <IconChevronRight
            size={16}
            stroke={1.5}
            style={{
              transition: 'transform 150ms ease',
              transform: open === true ? 'rotate(90deg)' : 'none',
            }}
          />
        </ActionIcon>
      )}
      <Glyph size={16} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden />
      {outcome.hint === null ? (
        words
      ) : (
        <Tooltip label={outcome.hint} multiline maw={320}>
          {words}
        </Tooltip>
      )}
      {showTitle ? (
        <Text fz={13} c="dimmed" lineClamp={1} style={{ flex: 1, minWidth: 0 }}>
          {finding.title}
        </Text>
      ) : (
        <span style={{ flex: 1 }} />
      )}
      {outcome.link === null ? null : (
        <Anchor
          ref={link}
          component="button"
          type="button"
          fz={13}
          style={{ flex: 'none' }}
          onClick={outcome.link.open}
        >
          {outcome.link.label}
        </Anchor>
      )}
      {reopen.isError ? (
        <Text fz={12} c="red" role="alert" style={{ flex: 'none' }}>
          {`Couldn't reopen: ${reopen.error.message}`}
        </Text>
      ) : null}
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label="More for this finding">
            <IconDots size={16} stroke={1.5} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            disabled={reopen.isPending}
            onClick={() => {
              reopen.mutate();
            }}
          >
            Reopen Finding
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
}
