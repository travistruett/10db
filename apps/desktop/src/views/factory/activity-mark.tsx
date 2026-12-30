import { DELEGATED_ANSWER_KEY, NoticeDecider, type ActivityRow } from '@10db/contracts';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconEye,
  IconFolder,
  IconGitBranch,
  IconGitPullRequest,
  IconInfoCircle,
  IconListCheck,
  IconRefresh,
  IconRobot,
  type Icon,
} from '@tabler/icons-react';

/** The icon of a kind of notice, by what its key starts with; a kind with none here takes the plain one. */
const KIND_ICONS: ReadonlyMap<string, Icon> = new Map([
  ['watchpoint', IconEye],
  ['status', IconGitPullRequest],
  ['flaky-check', IconGitPullRequest],
  ['steps-added', IconListCheck],
  ['stopped-run', IconRefresh],
  ['stall-restart', IconRefresh],
  ['done-by-pr', IconCircleCheck],
  ['worktree-saved', IconFolder],
  ['branch-deleted', IconGitBranch],
]);

function iconOf(row: ActivityRow): Icon {
  if (row.decision?.by === NoticeDecider.Agent || row.key.startsWith(DELEGATED_ANSWER_KEY))
    return IconRobot;
  return KIND_ICONS.get(row.key.split(':')[0] ?? '') ?? IconInfoCircle;
}

function KindMark({ icon: Mark }: { readonly icon: Icon }) {
  return <Mark size={18} stroke={1.6} color="var(--mantine-color-dimmed)" aria-hidden />;
}

/** What kind of thing a row tells, in the column every row's icon stands in: an orange triangle for a warning. */
export function ActivityMark({ row }: { readonly row: ActivityRow }) {
  if (row.tone === 'warning')
    return (
      <IconAlertTriangle
        size={18}
        stroke={1.6}
        color="var(--mantine-color-orange-text)"
        aria-label="Warning"
      />
    );
  return <KindMark icon={iconOf(row)} />;
}
