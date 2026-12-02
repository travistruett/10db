import { Text } from '@mantine/core';

/** Dropdown width for a menu whose items carry a hint, so each hint wraps to at most two lines. */
export const HINTED_MENU_WIDTH = 280;

/** A menu item's name with a dim line under it saying what it does, for menus whose items aren't self-evident. */
export function MenuItemText({ label, hint }: { readonly label: string; readonly hint: string }) {
  return (
    <>
      <Text size="sm">{label}</Text>
      <Text size="xs" c="dimmed" mt={2}>
        {hint}
      </Text>
    </>
  );
}
