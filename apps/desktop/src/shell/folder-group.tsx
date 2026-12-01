import { IconFolder, IconFolderOpen } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import classes from './folder-group.module.css';

/** A panel's folder row: an open or closed folder and a name, folding the rows under it when pressed. */
export function FolderGroup({
  label,
  open,
  onToggle,
}: {
  readonly label: string;
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  return (
    // A label of the list, not a control in it: a listbox holds only its options, so the fold is the pointer's.
    <div
      role="presentation"
      className={classes['group']}
      data-open={open ? '' : undefined}
      onClick={onToggle}
    >
      {open ? (
        <IconFolderOpen size={16} stroke={1.5} className={classes['folder']} aria-hidden="true" />
      ) : (
        <IconFolder size={16} stroke={1.5} className={classes['folder']} aria-hidden="true" />
      )}
      <span className={classes['name']}>{label}</span>
    </div>
  );
}
