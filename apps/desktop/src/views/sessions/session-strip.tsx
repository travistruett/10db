import { counted } from '@10db/contracts';
import { Group, Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconLayoutSidebarRight, IconMessages } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useFrameSlots } from '../../shell/frame-slots';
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

/**
 * The one Plan Tasks switch: a quiet chip while off, "Planning" in the accent tone while on. The phone shows the plan
 * on a page of its own, so there the chip names only the mode it switches.
 */
export function PlanChip({ open, onToggle, pending }: StripPlan) {
  const { listFirst } = useFrameSlots();
  return (
    <Tooltip label={`${PLAN_PANEL_NAME} · ⇧Tab`}>
      <UnstyledButton
        className={classes['toggle']}
        data-phone={listFirst ? '' : undefined}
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
        <span className={classes['label']}>{open || listFirst ? 'Planning' : PLAN_PANEL_NAME}</span>
      </UnstyledButton>
    </Tooltip>
  );
}

export interface StripSecondOpinion {
  readonly onOpen: () => void;
  readonly pending: boolean;
}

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
  step,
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
  /** The phone's git step, which the window has in its title row. */
  readonly step?: ReactNode;
}) {
  const { listFirst } = useFrameSlots();
  const { totals } = changes ?? { totals: null };
  if (listFirst)
    return (
      // The plan and the changes are pages of their own there, the agent shows in the model's name, and a second
      // opinion is in the ⋯ menu, so what is left has room for a finger.
      <Group gap={8} wrap="nowrap" className={classes['strip']} data-phone="">
        <Text size="xs" c="dimmed" truncate title={place} className={classes['place']}>
          {place}
        </Text>
        {context}
        {plan === undefined ? null : <PlanChip {...plan} />}
        {step}
      </Group>
    );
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
                : `Changes: ${counted(totals.files, 'file', 'files')}, ${String(totals.added)} added, ${String(totals.removed)} removed`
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
