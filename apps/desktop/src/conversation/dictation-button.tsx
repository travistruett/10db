import { ActionIcon } from '@mantine/core';
import { IconMicrophone } from '@tabler/icons-react';
import type { RefObject } from 'react';
import { isTauri } from '../desktop/tauri';

export interface DictationButtonProps {
  /** The input the spoken text lands in; it is focused before dictation starts. */
  readonly inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  readonly disabled?: boolean;
  readonly onStart: () => void;
}

/** Dictates into the input; only the desktop shell can, so a browser shows none. */
export function DictationButton({ inputRef, disabled = false, onStart }: DictationButtonProps) {
  if (!isTauri()) return null;
  return (
    <ActionIcon
      variant="subtle"
      size="lg"
      aria-label="Dictate"
      disabled={disabled}
      // The button must not take focus: the words go to the field that has it.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        inputRef.current?.focus();
        onStart();
      }}
    >
      <IconMicrophone size={18} stroke={1.5} />
    </ActionIcon>
  );
}
