import { Group, Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconLayoutSidebarRight, IconMessages } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { PLAN_PANEL_NAME } from './plan/plan-words';
import classes from './session-strip.module.css';

export interface StripChanges {
  /** Null while the diff can't be read (a gone worktree whose pull request holds the changes). */
  readonly totals: {
    readonly files: number;
    readonly added: number;
    readonly removed: number;
  } | null;
  readonly open: boolean;
  readonly onToggle: () => void;
}

export interface StripPlan {
  readonly open: boolean;
  readonly onToggle: () => void;
  /** While the session's plan is being made. */
  readonly pending?: boolean;
}

/** The one Plan Tasks switch: a quiet chip while off, "Planning" in the accent tone while on. */
export function PlanChip({ open, onToggle, pending }: StripPlan) {
  return (
    <Tooltip label={`${PLAN_PANEL_NAME} · ⇧Tab`}>
      <UnstyledButton
        className={classes['toggle']}
        aria-pressed={open}
        aria-label={PLAN_PANEL_NAME}
        disabled={pending === true}
        onClick={onToggle}
        {...(open ? { 'data-on': '' } : {})}
      >
        {pending === true ? (
          <Loader size={10} />
        ) : (
          <IconLayoutSidebarRight size={12} stroke={1.5} />
        )}
        <span className={classes['label']}>{open ? 'Planning' : PLAN_PANEL_NAME}</span>
      </UnstyledButton>
    </Tooltip>
  );
}

export interface StripSecondOpinion {
  readonly onOpen: () => void;
  readonly pending: boolean;
}

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/**
 * The thin line under a session's composer: where the session works on the left, then the agent running it,
 * the context ring, the Plan toggle and what changed, which opens the Changes drawer.
 */
export function SessionStrip({
  place,
  agent,
  context,
  changes,
  plan,
  secondOpinion,
}: {
  /** The project and its git state, in git's words (`sessionMeta`). */
  readonly place: string;
  /** The agent's name ("Claude Code", "Codex"). */
  readonly agent: string;
  readonly context: ReactNode;
  /** Null when nothing has changed: the count shows only once there is something to open. */
  readonly changes: StripChanges | null;
  /** The Plan panel's toggle; absent where the session can't have a plan. */
  readonly plan?: StripPlan;
  /** Asks another model; absent where the session can't (sealed, project removed). */
  readonly secondOpinion?: StripSecondOpinion;
}) {
  const { totals } = changes ?? { totals: null };
  return (
    <Group gap={12} wrap="nowrap" className={classes['strip']}>
      <Text size="xs" c="dimmed" truncate title={place} className={classes['place']}>
        {place}
      </Text>
      <Tooltip label={`${agent} runs this session`}>
        <Text size="xs" c="dimmed" component="span" tabIndex={0} className={classes['agent']}>
          {agent}
        </Text>
      </Tooltip>
      {context}
      {plan === undefined ? null : <PlanChip {...plan} />}
      {secondOpinion === undefined ? null : (
        <Tooltip label="Ask another model to review this session">
          <UnstyledButton
            className={classes['toggle']}
            aria-label="Second Opinion"
            disabled={secondOpinion.pending}
            onClick={secondOpinion.onOpen}
          >
            {secondOpinion.pending ? <Loader size={10} /> : <IconMessages size={12} stroke={1.5} />}
            <span className={classes['label']}>Second Opinion</span>
          </UnstyledButton>
        </Tooltip>
      )}
      {changes === null ? null : (
        <Tooltip label={`${changes.open ? 'Hide' : 'Show'} the changes · ⌘⇧D`}>
          <UnstyledButton
            className={classes['changes']}
            aria-pressed={changes.open}
            aria-label={
              totals === null
                ? 'Changes'
                : `Changes: ${plural(totals.files, 'file', 'files')}, ${String(totals.added)} added, ${String(totals.removed)} removed`
            }
            onClick={changes.onToggle}
          >
            {totals === null ? (
              'Changes'
            ) : (
              <>
                <span className={classes['added']}>+{totals.added}</span>
                <span className={classes['removed']}>−{totals.removed}</span>
              </>
            )}
          </UnstyledButton>
        </Tooltip>
      )}
    </Group>
  );
}
