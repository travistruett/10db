import { CloseButton, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import classes from './board-toolbar.module.css';

/**
 * The Board's search over every column. ⌘F focuses it while the Board is shown (as the Inbox's search is),
 * and Escape clears it.
 */
export function BoardSearchField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'f') return;
      // A modal owns the keyboard while it is open.
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <TextInput
      ref={input}
      aria-label="Search Tasks"
      placeholder="Search"
      maxLength={200}
      className={classes['search']}
      leftSection={<IconSearch size={16} stroke={1.5} />}
      rightSection={
        value === '' ? null : (
          <CloseButton
            size="sm"
            aria-label="Clear Search"
            onClick={() => {
              onChange('');
              input.current?.focus();
            }}
          />
        )
      }
      value={value}
      onChange={(event) => {
        onChange(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && value !== '') {
          event.preventDefault();
          event.stopPropagation();
          onChange('');
        }
      }}
    />
  );
}
