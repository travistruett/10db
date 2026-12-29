import { counted } from '@10db/contracts';
import { Anchor, Group, Loader, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconGitBranch, IconLayoutSidebarRight } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useFrameSlots } from '../../shell/frame-slots';
import { PLAN_PANEL_NAME } from './plan/plan-words';
import type { SessionPlace, SessionStage } from './session-meta';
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

/** Where the change has got to, which opens its pull request. */
function Stage({ stage }: { readonly stage: SessionStage }) {
  return (
    <Anchor
      href={stage.url}
      target="_blank"
      rel="noreferrer"
      size="xs"
      truncate
      className={classes['stage']}
      data-tone={stage.tone}
      title="Open on GitHub"
    >
      {stage.text}
    </Anchor>
  );
}

/**
 * The line under a session's composer, the one home of its change: the branch, where the change has got to, how much
 * changed (which opens the Changes drawer) and the next git step.
 */
export function SessionStrip({
  place,
  changes,
  plan,
  step,
}: {
  readonly place: SessionPlace;
  /** Null when nothing has changed: the count shows only once there is something to open. */
  readonly changes: StripChanges | null;
  /** The phone's Planning switch; the window has it in the ⋯ menu and shows the plan beside the chat. */
  readonly plan?: StripPlan;
  /** The next git step's button. */
  readonly step: ReactNode;
}) {
  const { listFirst } = useFrameSlots();
  const { totals } = changes ?? { totals: null };
  const { stage } = place;
  const where = (
    <Group gap={6} wrap="nowrap" className={classes['place']} title={place.whole}>
      {place.onBranch ? <IconGitBranch size={14} stroke={1.5} className={classes['icon']} /> : null}
      <Text size="xs" c="dimmed" truncate>
        {place.where}
      </Text>
    </Group>
  );
  if (listFirst)
    return (
      // The plan and the changes are pages of their own there, and the step says what an open pull request waits for,
      // so what is left has room for a finger.
      <Group gap={8} wrap="nowrap" className={classes['strip']} data-phone="">
        {where}
        {stage?.tone === 'merged' ? <Stage stage={stage} /> : null}
        {plan === undefined ? null : <PlanChip {...plan} />}
        {step}
      </Group>
    );
  return (
    <Group gap={12} wrap="nowrap" className={classes['strip']}>
      {where}
      {stage === null ? null : <Stage stage={stage} />}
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
      {step}
    </Group>
  );
}
