import { Button, Text } from '@mantine/core';
import { IconEye } from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ConfirmModal } from '../../shell/confirm-modal';
import { EmptyState } from '../../shell/empty-state';
import { WATCHPOINTS_GUIDE } from './watchpoints-guide';

/**
 * Which row a page's drawer has open, or a new one, and the daemon's refusal of the last save. Asking for
 * another row while the open one has unsaved edits asks to discard them first. `keyOf` tells rows apart,
 * `name` says one in the question and `noun` says a new one.
 */
export function useRowEditing<T>({
  keyOf,
  name,
  noun,
}: {
  readonly keyOf: (row: T) => string;
  readonly name: (row: T) => string;
  readonly noun: string;
}) {
  const [editing, setEditing] = useState<T | null>(null);
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [switchTo, setSwitchTo] = useState<{ readonly to: T | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const opened = adding || editing !== null;
  const show = (to: T | null) => {
    setDirty(false);
    setProblem(null);
    setAdding(to === null);
    setEditing(to);
  };
  const request = (to: T | null) => {
    // The open row again changes nothing, and keeps its edits.
    if (opened && (editing === null ? null : keyOf(editing)) === (to === null ? null : keyOf(to)))
      return;
    if (dirty && opened) setSwitchTo({ to });
    else show(to);
  };
  const close = () => {
    setAdding(false);
    setEditing(null);
  };
  const discardModal = (
    <ConfirmModal
      opened={switchTo !== null}
      title="Discard Changes"
      confirmLabel="Discard"
      cancelLabel="Keep Editing"
      destructive
      onCancel={() => {
        setSwitchTo(null);
      }}
      onConfirm={() => {
        if (switchTo !== null) show(switchTo.to);
        setSwitchTo(null);
      }}
    >
      {`Discard your changes to ${editing === null ? `the new ${noun}` : name(editing)}?`}
    </ConfirmModal>
  );
  /** A page's save through `write`: `done` once it lands, and a refusal is kept in `problem`. */
  const saver =
    <N,>(write: (next: N) => Promise<unknown>) =>
    async (next: N, done: () => void) => {
      setProblem(null);
      try {
        await write(next);
        done();
      } catch (error) {
        setProblem(refusal(error));
      }
    };
  return { editing, opened, request, close, setDirty, problem, setProblem, saver, discardModal };
}

/** The daemon's refusal as words for the page. */
function refusal(error: unknown): string {
  return error instanceof Error ? error.message : 'The daemon refused the change.';
}

/** A list with nothing in it: the add, and the way to the guide. */
export function NothingWatched({
  addButton,
  onGuide,
}: {
  readonly addButton: ReactNode;
  readonly onGuide: () => void;
}) {
  return (
    <EmptyState
      icon={IconEye}
      title="Nothing watched yet"
      extra={
        <>
          {addButton}
          <Button variant="default" onClick={onGuide}>
            {WATCHPOINTS_GUIDE}
          </Button>
        </>
      }
    >
      Name the files you want to judge yourself, and 10db shows you every change to them.
    </EmptyState>
  );
}

/** How long a starter just added stays marked in its list. */
const ADDED_MARK_MS = 4000;

/**
 * The starter just added to a list: its row is highlighted and scrolled into view, and a line names it, for a
 * moment. The page marks it once the save has landed, so the row exists.
 */
export function useJustAdded() {
  const [added, setAdded] = useState<{ readonly key: string; readonly label: string } | null>(null);
  useEffect(() => {
    if (added === null) return undefined;
    document
      .querySelector(`[data-watchpoint-key="${CSS.escape(added.key)}"]`)
      ?.scrollIntoView({ block: 'center' });
    const timer = setTimeout(() => {
      setAdded(null);
    }, ADDED_MARK_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [added]);
  return {
    key: added?.key ?? null,
    mark: (starter: { readonly key: string; readonly label: string }) => {
      setAdded(starter);
    },
    note:
      added === null ? null : (
        // Stays in view while the page scrolls to the new row.
        <Text
          size="sm"
          role="status"
          py={6}
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 3,
            background: 'var(--mantine-color-body)',
          }}
        >
          {`Added ${added.label}.`}
        </Text>
      ),
  };
}
