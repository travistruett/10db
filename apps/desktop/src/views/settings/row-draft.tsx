import { Alert, Button, Stack } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { ChangedAlert } from './table-cells';

/**
 * The draft a drawer edits of one row of a project's named list, or of a new row when `row` is null, and
 * whether the row it was opened on still stands.
 */
export function useRowDraft<Row extends { readonly name: string }, Draft extends object>({
  rows,
  row,
  empty,
  toDraft,
  problem,
  clear,
  onDirty,
}: {
  readonly rows: readonly Row[];
  readonly row: Row | null;
  readonly empty: Draft;
  readonly toDraft: (row: Row) => Draft;
  /** The daemon's refusal of the last save. */
  readonly problem: string | null;
  /** Clears that refusal. */
  readonly clear: () => void;
  /** Told whether the draft differs from the row as it was opened. */
  readonly onDirty: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => (row === null ? empty : toDraft(row)));
  const [gone, setGone] = useState(false);
  // The row as it was when the drawer opened (or last showed the latest); a save is refused when it differs.
  const [base, setBase] = useState(row);
  const [changed, setChanged] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base === null ? empty : toDraft(base));
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  // Save is in the pinned footer: a refusal or a changed row comes into view, wherever the body scrolled.
  const alerts = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem !== null || gone || changed) alerts.current?.scrollIntoView({ block: 'nearest' });
  }, [problem, gone, changed]);
  return {
    draft,
    change: (next: Partial<Draft>): void => {
      clear();
      setDraft((d) => ({ ...d, ...next }));
    },
    /** The row's place in the list, -1 for a new one; null, with the reason shown, when it must not be saved. */
    place: (): number | null => {
      const index = base === null ? -1 : rows.findIndex((x) => x.name === base.name);
      if (base !== null && index < 0) {
        setGone(true);
        return null;
      }
      if (base !== null && JSON.stringify(rows[index]) !== JSON.stringify(base)) {
        setChanged(true);
        return null;
      }
      setGone(false);
      setChanged(false);
      return index;
    },
    showLatest: (): void => {
      const current = rows.find((x) => x.name === base?.name);
      if (current === undefined) return;
      clear();
      setBase(current);
      setDraft(toDraft(current));
      setChanged(false);
    },
    alerts,
    gone,
    changed,
  };
}

/** Why the last save did not happen, at the foot of the drawer's body. */
export function RowDraftAlerts({
  ref,
  noun,
  changed,
  gone,
  problem,
  onShowLatest,
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly noun: 'area' | 'hazard';
  readonly changed: boolean;
  readonly gone: boolean;
  readonly problem: string | null;
  readonly onShowLatest: () => void;
}) {
  return (
    <>
      <div ref={ref} />
      {changed ? <ChangedAlert noun={noun} onShowLatest={onShowLatest} /> : null}
      {gone ? (
        <Alert color="yellow" title={`This ${noun} changed`}>
          It was renamed or removed while this was open. Close this and open it again.
        </Alert>
      ) : null}
      {problem ? (
        <Alert color="red" title={`Couldn't save the ${noun}`}>
          {problem}
        </Alert>
      ) : null}
    </>
  );
}

/** The drawer of one row, or of a new one when `name` is null, with Cancel and Save pinned under it. */
export function RowDrawer({
  noun,
  name,
  saving,
  onSave,
  onClose,
  children,
}: {
  readonly noun: 'Area' | 'Hazard';
  readonly name: string | null;
  readonly saving: boolean;
  readonly onSave: () => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SurfaceDrawer
      opened
      onClose={onClose}
      label={name === null ? `Add ${noun}` : `${noun} ${name}`}
      title={name ?? `Add ${noun}`}
      closeOnClickOutside
      footer={
        <>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} onClick={onSave}>
            {name === null ? `Add ${noun}` : `Save ${noun}`}
          </Button>
        </>
      }
    >
      <Stack gap="lg">{children}</Stack>
    </SurfaceDrawer>
  );
}
