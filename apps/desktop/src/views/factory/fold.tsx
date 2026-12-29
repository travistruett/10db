import { Collapse, UnstyledButton } from '@mantine/core';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { ClippedText } from './clipped-text';
import classes from './factory-overview.module.css';

/** A row that opens and closes the rows under it, such as "5 pull requests open". */
export function Fold({
  label,
  detail,
  mark,
  children,
}: {
  readonly label: string;
  /** What the label leaves out, in the state column. */
  readonly detail?: string;
  readonly mark: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <div className={classes['fold']}>
      <div className={classes['row']}>
        <div className={classes['cols']}>
          <span className={classes['lineMark']}>{mark}</span>
          <UnstyledButton
            className={classes['lineOpen']}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            <span className={classes['lineTitleCell']}>
              <ClippedText text={label} c="dimmed" size="sm" className={undefined} />
            </span>
            {detail === undefined ? null : (
              <ClippedText text={detail} c="dimmed" className={classes['lineState']} />
            )}
            <span className={classes['when']}>
              <Chevron size={14} stroke={1.5} aria-hidden />
            </span>
          </UnstyledButton>
        </div>
      </div>
      <Collapse expanded={open} keepMounted={false}>
        <div className={classes['foldRows']}>{children}</div>
      </Collapse>
    </div>
  );
}
