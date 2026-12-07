import { FirstChangeKind, WorkPlace, type ChatWork, type ChatWorkStateDto } from '@10db/contracts';
import { Box, Button, Code, Group, Text, Tooltip } from '@mantine/core';
import { OWNS_ESCAPE_ATTRIBUTE } from '../../conversation/escape';
import { WAITING_BORDER, WaitingDot } from '../../conversation/waiting-mark';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

// Sessions spec §3: the bar above the composer that asks where a session's work happens, the first time it
// goes to change files.

export interface WorkBarProps {
  /** The agent's name, `capabilities.label`. */
  readonly agentLabel: string;
  /** The branch the builder's checkout is on, said under the question; null while it is not known. */
  readonly branch: string | null;
  /** The session's work state, once read; the bar is drawn without it. */
  readonly state: ChatWorkStateDto | undefined;
  /** Esc hid the bar; it stays hidden until a refused change asks again. */
  readonly onHide: () => void;
  readonly onChoose: (place: 'here' | 'branch') => void;
  readonly pending: boolean;
  /** What the daemon said of a choice that came too late: where the session works now. */
  readonly settled: ChatWork | null;
  /** The choice's failure, said beside the buttons. */
  readonly error: string | null;
}

/** The holder's sentence as a clause: the daemon writes it with a backticked branch and a closing period. */
const holderWords = (holder: string): string => holder.replaceAll('`', '').replace(/\.$/, '');

const files = (n: number): string => `${String(n)} uncommitted ${n === 1 ? 'file' : 'files'}`;

/** What a choice that lost to another says: the place that won. */
export function settledWords(work: ChatWork): string {
  switch (work.place) {
    case WorkPlace.Here:
      return 'This session already works here, in your checkout.';
    case WorkPlace.Moving:
    case WorkPlace.Branch:
      return work.branch === null
        ? 'This session already moved to a new branch.'
        : `This session already moved to ${work.branch}.`;
    case WorkPlace.Choosing:
      return 'This session is still waiting for your choice.';
  }
}

/**
 * The question and its two answers. 1 and 2 choose, Enter takes the project's last answer once there is one,
 * Esc hides the bar, and it takes focus when it appears unless the builder is typing in the composer.
 */
export function WorkBar({
  agentLabel,
  branch,
  state,
  onHide,
  onChoose,
  pending,
  settled,
  error,
}: WorkBarProps): ReactNode {
  const bar = useRef<HTMLDivElement | null>(null);
  // Whether the bar itself, not one of its buttons, holds focus: only then is Enter the bar's.
  const [focused, setFocused] = useState(false);
  // A command outside the sandbox cannot run on a branch, so it is the checkout's alone: no earlier answer is offered.
  // A state read before the ask (its place is not yet choosing) carries the schema's default `askedFor`, so it counts as
  // unread too: the bar may open on a cached one.
  const read = state?.place === WorkPlace.Choosing;
  const command = read && state.askedFor === FirstChangeKind.Command;
  const last = read && !command ? (state.lastChoice ?? null) : null;
  // The filled button is the offered answer; with no earlier answer, a new branch is, unless only the checkout can run it.
  // Until the work state of this ask is read nothing is offered: its command flag decides the default, and a default
  // drawn first would flip.
  const offered = !read ? null : command ? WorkPlace.Here : (last ?? WorkPlace.Branch);
  const hereWords = 'Your Checkout';
  const branchWords = 'A New Branch';
  useEffect(() => {
    const active = document.activeElement;
    // Typing is words in a field; an empty composer, which a tab opens focused, does not keep the bar away.
    const typing =
      (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) &&
      active.value !== '';
    if (!typing) bar.current?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // A choice on its way is not asked twice.
    if (event.key === '1' || event.key === '2') {
      if (!pending) onChoose(event.key === '1' ? WorkPlace.Here : WorkPlace.Branch);
    } else if (event.key === 'Enter') {
      // A focused button's Enter is its own click, and a held key is the one that sent the message.
      if (last === null || event.target !== event.currentTarget) return;
      if (event.shiftKey || event.repeat) return;
      if (!pending) onChoose(last);
    } else if (event.key === 'Escape') onHide();
    else return;
    event.preventDefault();
  };

  const uncommitted = state?.uncommittedInCheckout ?? 0;
  const holder = state?.holder ?? null;
  const refusal = error ?? state?.refusal ?? null;
  return (
    // The bar answers 1, 2, Enter and Esc while it has focus; its buttons are the pointer's way.
    <Box
      ref={bar}
      role="group"
      aria-label="Where this work happens"
      tabIndex={-1}
      // Esc hides the bar; the turn's Stop must not hear it too.
      {...{ [OWNS_ESCAPE_ATTRIBUTE]: '' }}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        setFocused(event.target === event.currentTarget);
      }}
      onBlur={() => {
        setFocused(false);
      }}
      mx="md"
      mb="xs"
      px={12}
      py={10}
      style={{
        background: 'var(--mantine-color-default)',
        borderRadius: 12,
        border: WAITING_BORDER,
        outline: 'none',
      }}
    >
      <Text size="sm">
        <WaitingDot />
        <b>
          {!read
            ? `${agentLabel} needs a place to work.`
            : command
              ? `${agentLabel} wants to run a command outside its sandbox.`
              : `${agentLabel} is about to start changing files.`}
        </b>{' '}
        Where should this work happen?
      </Text>
      {branch === null ? null : (
        <Text size="xs" c="dimmed">
          Your checkout is on <Code>{branch}</Code>
        </Text>
      )}
      {command ? (
        <Text size="xs" c="dimmed">
          A New Branch can’t run a command outside its sandbox, so this one needs your checkout.
        </Text>
      ) : null}
      {uncommitted === 0 || command ? null : (
        <Text size="xs" c="dimmed">
          A New Branch starts from your last commit. Your {files(uncommitted)} stay in your
          checkout.
        </Text>
      )}
      {holder === null ? null : (
        <Text size="xs" c="dimmed">
          {holderWords(holder)}; this session will wait for it.
        </Text>
      )}
      {refusal === null ? null : (
        <Text size="xs" c="red" role="alert">
          {refusal}
        </Text>
      )}
      {settled === null ? null : (
        <Text size="xs" c="dimmed" role="status">
          {settledWords(settled)}
        </Text>
      )}
      {last === null ? null : (
        <Text size="xs" c="dimmed">
          You chose {last === WorkPlace.Here ? hereWords : branchWords} last time in this project.
          {focused ? ' Press Enter to choose it again.' : ''}
        </Text>
      )}
      <Group gap="xs" mt={8}>
        <Tooltip
          multiline
          w={260}
          openDelay={300}
          label={
            branch === null
              ? 'Works right in your checkout. Changes show up in your working tree.'
              : `Works right in your checkout on ${branch}. Changes show up in your working tree.`
          }
        >
          <Button
            size="xs"
            variant={offered === WorkPlace.Here ? 'filled' : 'default'}
            disabled={pending}
            onClick={() => {
              onChoose(WorkPlace.Here);
            }}
          >
            {hereWords}
          </Button>
        </Tooltip>
        <Tooltip
          multiline
          w={260}
          openDelay={300}
          label={
            command
              ? 'Works on its own branch in a separate folder, which can’t run a command outside its sandbox. Your checkout stays as it is.'
              : 'Works on its own branch in a separate folder. Your checkout stays as it is.'
          }
        >
          <Button
            size="xs"
            variant={offered === WorkPlace.Branch ? 'filled' : 'default'}
            disabled={pending}
            onClick={() => {
              onChoose(WorkPlace.Branch);
            }}
          >
            {branchWords}
          </Button>
        </Tooltip>
      </Group>
    </Box>
  );
}
