import { ActionIcon } from '@mantine/core';
import { IconMicrophone } from '@tabler/icons-react';
import type { RefObject } from 'react';
import { isTauri } from '../desktop/tauri';

export interface DictationButtonProps {
  /** The input the spoken text lands in; it is focused before dictation starts. */
  readonly inputRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  readonly disabled?: boolean;
  /** `lg` stands in a composer's bar, `sm` in a field's corner, where Tab goes on to the next field. */
  readonly size?: 'sm' | 'lg';
  readonly onStart: () => void;
}

/** Dictates into the input; only the desktop shell can, so a browser shows none. */
export function DictationButton({
  inputRef,
  disabled = false,
  size = 'lg',
  onStart,
}: DictationButtonProps) {
  if (!isTauri()) return null;
  return (
    <ActionIcon
      variant="subtle"
      {...(size === 'sm' ? { color: 'gray', tabIndex: -1 } : {})}
      size={size}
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
      <IconMicrophone size={size === 'lg' ? 18 : 15} stroke={1.5} />
    </ActionIcon>
  );
}
