import { Menu, Text } from '@mantine/core';
import { useId, type ReactNode } from 'react';

export interface MenuActionProps {
  readonly label: string;
  /** One short line under the label saying what the action does. */
  readonly byline: string;
  readonly color?: string;
  /** An icon at the item's left, for a menu whose items are ways to do one thing. */
  readonly icon?: ReactNode;
  /** The label drawn heavier, for the menu's leading ways. */
  readonly strong?: boolean;
  readonly disabled?: boolean;
  /** The menu closes after the click unless this is false, for an action whose answer shows in the menu. */
  readonly closeMenuOnClick?: boolean;
  readonly onClick: () => void;
}

/** A menu item with a line under its label saying what it does; the line is the item's description. */
export function MenuAction({
  label,
  byline,
  color,
  icon,
  strong,
  disabled,
  closeMenuOnClick,
  onClick,
}: MenuActionProps): ReactNode {
  const id = useId();
  return (
    <Menu.Item
      {...(color === undefined ? {} : { color })}
      // The icon stays level with the label when the line under it wraps.
      {...(icon === undefined
        ? {}
        : {
            leftSection: <span style={{ display: 'flex', marginTop: 2 }}>{icon}</span>,
            style: { alignItems: 'flex-start' },
          })}
      disabled={disabled === true}
      {...(closeMenuOnClick === undefined ? {} : { closeMenuOnClick })}
      onClick={onClick}
      aria-label={label}
      aria-describedby={id}
    >
      <Text size="sm" c="inherit" fw={strong === true ? 500 : undefined}>
        {label}
      </Text>
      <Text id={id} size="xs" c="dimmed" maw={300}>
        {byline}
      </Text>
    </Menu.Item>
  );
}
