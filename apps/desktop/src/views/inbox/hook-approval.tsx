import {
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  HookApprovalDetail,
  type InboxItemDto,
  type HookReview,
} from '@10db/contracts';
import { Checkbox, Code, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useState, useSyncExternalStore } from 'react';

/** The hooks a project's hook approval card asks about, when `item` is one, else null. */
export function hookReview(item: InboxItemDto): HookApprovalDetail | null {
  const parsed = HookApprovalDetail.safeParse(item.detail?.[HOOK_APPROVAL_DETAIL]);
  return parsed.success ? parsed.data : null;
}

/** The words for a hook card's stable choices: the four of a card that asks, and the one of a card that only tells. */
export const HOOK_APPROVAL_LABELS: Readonly<Record<string, string>> = {
  [HookApprovalChoice.AllowAll]: 'Allow All',
  [HookApprovalChoice.AllowSelected]: 'Allow Selected',
  [HookApprovalChoice.NotNow]: 'Not Now',
  [HookApprovalChoice.KeepOff]: 'Keep Off Until Changed',
  [HookApprovalChoice.Acknowledge]: 'Got It',
};

/** The answers that act on the ticked hooks alone, and send them as picks. */
export const PICKS_CHOICES: ReadonlySet<string> = new Set([
  HookApprovalChoice.AllowSelected,
  HookApprovalChoice.KeepOff,
]);

// Every hook starts ticked, so the store keeps the ones the builder unticked, per card, for the window.
const unticked = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const NONE: ReadonlySet<string> = new Set();

const hookSelection = {
  get: (itemId: string): ReadonlySet<string> => unticked.get(itemId) ?? NONE,
  toggle: (itemId: string, hash: string, ticked: boolean): void => {
    const next = new Set(unticked.get(itemId));
    if (ticked) next.delete(hash);
    else next.add(hash);
    unticked.set(itemId, next);
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** The hashes ticked on a hook card: every hook it asks about that the builder hasn't unticked. */
export function hookPicks(item: InboxItemDto): string[] {
  const review = hookReview(item);
  if (review === null) return [];
  const off = hookSelection.get(item.id);
  return review.pending
    .filter((hook) => !hook.owned && !off.has(hook.hash))
    .map((hook) => hook.hash);
}

/**
 * True while Keep Off Until Changed is chosen on a hook card with nothing ticked: it keeps only ticked hooks
 * off, so the answer waits for one, and the daemon refuses it anyway.
 */
export function useNoHookPicked(item: InboxItemDto, choice: string | null): boolean {
  useSyncExternalStore(hookSelection.subscribe, () => hookSelection.get(item.id));
  return (
    choice === HookApprovalChoice.KeepOff &&
    hookReview(item) !== null &&
    hookPicks(item).length === 0
  );
}

/**
 * Each hook the card asks about, ticked by default, with what it runs on expand. The hooks on 10db's guarded
 * events are listed apart, with no tick: no answer runs them in a sandboxed session. A card that asks about
 * none lists only those, under the one thing its title and brief haven't said.
 */
export function HookApprovalDetails({
  item,
  review,
}: {
  readonly item: InboxItemDto;
  readonly review: HookApprovalDetail;
}) {
  const off = useSyncExternalStore(hookSelection.subscribe, () => hookSelection.get(item.id));
  const runnable = review.pending.filter((hook) => !hook.owned);
  const asks = runnable.length > 0;
  return (
    <Stack gap="xs">
      {asks ? (
        <Text size="xs" c="dimmed">
          An approved hook runs outside the sandbox, with the session’s environment. Any change to
          it asks again. Keep Off Until Changed keeps the ticked hooks out of this project’s
          sandboxed sessions and stops asking until one changes; it runs nothing. A Full access chat
          loads the repo’s settings itself and runs its hooks.
        </Text>
      ) : null}
      {runnable.map((hook) => (
        <HookRow
          key={hook.hash}
          hook={hook}
          ticked={!off.has(hook.hash)}
          onTick={(ticked) => {
            hookSelection.toggle(item.id, hook.hash, ticked);
          }}
        />
      ))}
      {review.leftOut.length > 0 ? (
        <>
          <Text size="xs" c="dimmed" mt={asks ? 'xs' : 0}>
            {asks
              ? 'Can’t run in sandboxed sessions, since 10db’s guard owns their events. A Full access chat runs them, as Claude Code does.'
              : 'A Full access chat loads the repo’s settings itself and runs these hooks, as Claude Code does.'}
          </Text>
          {review.leftOut.map((hook) => (
            <HookRow key={hook.hash} hook={hook} ticked={null} onTick={() => undefined} />
          ))}
        </>
      ) : null}
    </Stack>
  );
}

function HookRow({
  hook,
  ticked,
  onTick,
}: {
  readonly hook: HookReview;
  /** Null for a hook no answer can run: it has no tick. */
  readonly ticked: boolean | null;
  readonly onTick: (ticked: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const where = hook.matcher === '' ? hook.event : `${hook.event} · ${hook.matcher}`;
  return (
    <div>
      <Group gap="xs" wrap="nowrap">
        {ticked === null ? null : (
          <Checkbox
            size="xs"
            checked={ticked}
            aria-label={`Run ${where}`}
            onChange={(event) => {
              onTick(event.currentTarget.checked);
            }}
          />
        )}
        <UnstyledButton
          aria-expanded={expanded}
          onClick={() => {
            setExpanded((open) => !open);
          }}
        >
          <Group gap={4} wrap="nowrap">
            {expanded ? (
              <IconChevronDown size={14} stroke={1.5} />
            ) : (
              <IconChevronRight size={14} stroke={1.5} />
            )}
            <Text size="sm">{where}</Text>
            <Text size="xs" c="dimmed">
              {hook.type}
            </Text>
          </Group>
        </UnstyledButton>
      </Group>
      <Collapse expanded={expanded}>
        <Code block mt={4} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {hook.shown}
        </Code>
      </Collapse>
    </div>
  );
}
