import { Menu, Text } from '@mantine/core';
import { useRemoteHost } from '../../hosts/remote-host';
import { planToggleLabel } from './plan/plan-words';

/** What a session's menu does; an action left out leaves its item out. */
export interface SessionActions {
  readonly onRename?: () => void;
  /** Opens a fresh tab to nest in the session; left out where it is as deep as sessions nest. */
  readonly onNest?: () => void;
  /** Opens or closes the planning panel; the item says to close it while `planOpen`, else to show it. */
  readonly onTogglePlan?: () => void;
  readonly planOpen?: boolean;
  /** Opens the Second Opinion dialog on a fresh Draft. */
  readonly onSecondOpinion?: () => void;
  /** The agent offers Open in Terminal and the session can go there now. */
  readonly onOpenInTerminal?: () => void;
  /** Opens what the session discusses: a task, or a Radar report or finding. */
  readonly origin?: { readonly label: string; readonly onOpen: () => void };
  readonly onMakeTask?: () => void;
  readonly onArchive?: () => void;
  readonly onClose: () => void;
}

/** The items of a session's menu, in the panel's right-click menu and the title row's ⋯. */
export function SessionMenuItems({ actions }: { readonly actions: SessionActions }) {
  // A window showing another Mac opens no terminal there: it only copies the command.
  const remote = useRemoteHost() !== null;
  return (
    <>
      {actions.onRename === undefined ? null : (
        <Menu.Item onClick={actions.onRename}>Rename</Menu.Item>
      )}
      {actions.onNest === undefined ? null : (
        <Menu.Item onClick={actions.onNest}>New Nested Session</Menu.Item>
      )}
      {actions.onTogglePlan === undefined ? null : (
        <Menu.Item
          onClick={actions.onTogglePlan}
          rightSection={
            <Text size="xs" c="dimmed">
              ⇧Tab
            </Text>
          }
        >
          {planToggleLabel(actions.planOpen === true)}
        </Menu.Item>
      )}
      {actions.onSecondOpinion === undefined ? null : (
        <Menu.Item onClick={actions.onSecondOpinion}>Second Opinion</Menu.Item>
      )}
      {actions.onOpenInTerminal === undefined ? null : (
        <Menu.Item onClick={actions.onOpenInTerminal}>
          {remote ? 'Copy Command' : 'Open in Terminal'}
        </Menu.Item>
      )}
      {actions.origin === undefined ? null : (
        <Menu.Item onClick={actions.origin.onOpen}>{actions.origin.label}</Menu.Item>
      )}
      {actions.onMakeTask === undefined ? null : (
        <Menu.Item onClick={actions.onMakeTask}>Make a Board Task</Menu.Item>
      )}
      {actions.onArchive === undefined ? null : (
        <Menu.Item onClick={actions.onArchive}>Archive</Menu.Item>
      )}
      <Menu.Item onClick={actions.onClose}>Close</Menu.Item>
    </>
  );
}
