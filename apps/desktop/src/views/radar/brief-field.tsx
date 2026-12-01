import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { IconPencil } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useUnsavedReporter } from '../../shell/unsaved-guard';
import classes from './brief-field.module.css';
import type { BriefField as FieldKey, BriefValues } from './brief-values';
import type { EditorProps } from './brief-editors';

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** How an edit in progress is kept: as the field is left, or when the editor's Done is pressed. */
export const CommitOn = { Blur: 'blur', Done: 'done' } as const;
export type CommitOn = (typeof CommitOn)[keyof typeof CommitOn];

/**
 * One brief field. Its value is a button that opens its editor in place; Enter or leaving the field saves
 * (an editor with several controls has a Done button instead) and Esc puts the old value back. A refusal
 * stays under the editor with the edit still open.
 */
export function BriefFieldRow<K extends FieldKey>({
  label,
  field,
  values,
  display,
  empty,
  editor,
  commit = CommitOn.Blur,
  startFrom,
  onSave,
  readOnly = false,
}: {
  readonly label: string;
  readonly field: K;
  readonly values: BriefValues;
  /** The value drawn when it is set. */
  readonly display: (value: BriefValues[K]) => ReactNode;
  /** The value is unset: the dim words that stand for it, or null when the field is hidden while empty. */
  readonly empty: (value: BriefValues[K]) => boolean;
  readonly editor: (props: EditorProps<BriefValues[K]>) => ReactNode;
  readonly commit?: CommitOn;
  /** What an edit starts from when the field is unset: a rhythm opens on its default. */
  readonly startFrom?: (saved: BriefValues[K]) => BriefValues[K];
  /** Saves the one field; rejects with the daemon's words. */
  readonly onSave: (field: K, value: BriefValues[K]) => Promise<unknown>;
  readonly readOnly?: boolean;
}) {
  const saved = values[field];
  // `from` is the value when the edit opened: only a change from it is saved, so an untouched field never
  // undoes what the conversation wrote meanwhile.
  const [draft, setDraft] = useState<{
    readonly from: BriefValues[K];
    readonly value: BriefValues[K];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The latest edit, kept as it is typed: a blur can come in the same event as the last change (a tag accepted
  // as the field is left), before that change is drawn, so Save reads this and not the render's draft.
  const [latest] = useState(
    () => new Map<'edit', { from: BriefValues[K]; value: BriefValues[K] }>(),
  );
  // Reported as the edit changes, not after a render, so a button pressed in the same event as a save sees
  // whether that save left the field clean. A refused save leaves the draft open and the field reported.
  const reportUnsaved = useUnsavedReporter(label);
  const change = (next: typeof draft): void => {
    if (next === null) latest.delete('edit');
    else latest.set('edit', next);
    setDraft(next);
    reportUnsaved(next !== null && !sameValue(next.from, next.value));
  };
  const unset = empty(saved);
  // A saved topic's page leaves out what was never set.
  if (readOnly && unset) return null;
  const open = (): void => {
    setError(null);
    change({ from: saved, value: startFrom === undefined ? saved : startFrom(saved) });
  };
  const close = (): void => {
    change(null);
    setError(null);
  };
  const save = (): void => {
    const edit = latest.get('edit');
    if (edit === undefined || saving) return;
    if (sameValue(edit.from, edit.value)) {
      close();
      return;
    }
    setSaving(true);
    onSave(field, edit.value)
      .then(close)
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not save this.');
      })
      .finally(() => {
        setSaving(false);
      });
  };
  return (
    <Stack gap={2}>
      <Text className={classes['label']} component="div">
        {label}
      </Text>
      {draft === null ? (
        readOnly ? (
          <Text size="sm" c={unset ? 'dimmed' : 'var(--mantine-color-bright)'} component="div">
            {display(saved)}
          </Text>
        ) : (
          <button
            type="button"
            className={classes['value']}
            aria-label={`Edit ${label}`}
            onClick={open}
          >
            <span className={classes['body']}>
              {unset ? (
                <Text size="sm" c="dimmed" component="span">
                  Not yet
                </Text>
              ) : (
                display(saved)
              )}
            </span>
            <IconPencil className={classes['pencil']} size={14} stroke={1.5} aria-hidden />
          </button>
        )
      ) : (
        <Box
          role="group"
          aria-label={label}
          onBlur={(event) => {
            // Leaving the field saves it; an editor with several controls saves as focus leaves the group.
            if (!event.currentTarget.contains(event.relatedTarget)) save();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
        >
          {editor({
            label,
            value: draft.value,
            autoFocus: true,
            onChange: (next) => {
              change({ from: draft.from, value: next });
            },
            onEnter: save,
          })}
          {commit === CommitOn.Done ? (
            <Group gap="xs" mt="xs">
              <Button size="compact-sm" onClick={save}>
                Done
              </Button>
              <Button size="compact-sm" variant="subtle" onClick={close}>
                Cancel
              </Button>
            </Group>
          ) : null}
          {error === null ? null : (
            <Text size="xs" c="red" mt={4} role="alert">
              {error}
            </Text>
          )}
        </Box>
      )}
    </Stack>
  );
}
