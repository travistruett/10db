import { Button, Menu, Modal, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconCheck, IconChevronDown, IconDeviceDesktop, IconPlus } from '@tabler/icons-react';
import { useState, type ReactNode } from 'react';
import { useBusyLaneCount } from '../desktop/sync';
import { ConfirmModal } from '../shell/confirm-modal';
import { useRailMode } from '../shell/rail-mode';
import { AddHostModal } from './add-host-modal';
import { hostsAvailable, readHostState, selectHost } from './host-store';
import { useRemoteHost } from './remote-host';
import classes from '../shell/rail.module.css';

/** The shell's host list: read once per load, since every switch reloads, and again after a Remove. */
export const HOST_STATE_KEY = ['shell', 'hosts'] as const;

export function useHostState() {
  return useQuery({
    queryKey: HOST_STATE_KEY,
    queryFn: () => readHostState(),
    enabled: hostsAvailable(),
    staleTime: Infinity,
  });
}

const THIS_MAC = 'This Mac';

/** A switch that would stop this Mac's work, waiting on its confirm. */
type Leaving =
  | { readonly kind: 'select'; readonly url: string; readonly name: string }
  | { readonly kind: 'add' };

/**
 * Choosing a Mac or Add Host. Leaving This Mac while its tasks run asks first, naming how many stop: the shell
 * stops this Mac's daemon, as Quit does, before the window shows another. `dialogs` holds that confirm and Add Host.
 */
export function useHostSwitch(): {
  readonly choose: (url: string | null, name: string) => void;
  readonly addHost: () => void;
  readonly dialogs: ReactNode;
} {
  const remote = useRemoteHost();
  const busy = useBusyLaneCount();
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // A count not yet read, or not readable, asks too: the switch would stop whatever runs.
  const stopsWork = remote === null && busy !== 0;

  const go = (url: string | null) => {
    setSwitching(true);
    setError(null);
    // Success reloads the window onto the chosen Mac.
    selectHost(url).catch((failure: unknown) => {
      setSwitching(false);
      setError(failure instanceof Error ? failure.message : String(failure));
    });
  };
  const where = leaving?.kind === 'select' ? leaving.name : 'the new host';
  const stopping =
    busy === null
      ? `10db couldn't count the tasks running on this Mac. Any that run stop when the window shows ${where}.`
      : `${String(busy)} ${busy === 1 ? 'task is' : 'tasks are'} running on this Mac. ${busy === 1 ? 'It stops' : 'They stop'} when the window shows ${where}.`;
  return {
    choose: (url, name) => {
      if (url === (remote?.url ?? null)) return;
      if (url !== null && stopsWork) setLeaving({ kind: 'select', url, name });
      else go(url);
    },
    addHost: () => {
      if (stopsWork) setLeaving({ kind: 'add' });
      else setAdding(true);
    },
    dialogs: (
      <>
        <ConfirmModal
          opened={leaving !== null}
          title="Leave This Mac?"
          confirmLabel={leaving?.kind === 'add' ? 'Stop and Add Host' : 'Stop and Switch'}
          destructive
          loading={switching}
          error={error}
          onCancel={() => {
            setLeaving(null);
            setError(null);
          }}
          onConfirm={() => {
            if (leaving === null) return;
            if (leaving.kind === 'select') {
              go(leaving.url);
              return;
            }
            setLeaving(null);
            setAdding(true);
          }}
        >
          {stopping}
        </ConfirmModal>
        <Modal
          opened={leaving === null && error !== null}
          onClose={() => {
            setError(null);
          }}
          title="Couldn't Switch"
          centered
        >
          <Text size="sm">{error}</Text>
        </Modal>
        <AddHostModal
          opened={adding}
          onClose={() => {
            setAdding(false);
          }}
        />
      </>
    ),
  };
}

/**
 * The menu of Macs the window may show: This Mac, each host (an unpaired one marked Pair Again) and Add Host.
 * The rail's foot draws it above Settings once a host is saved, as the shown Mac's name (an icon with the name in
 * its tooltip when the rail is icons only); Settings › Host draws it as a button.
 */
export function HostSwitcher({ place }: { readonly place: 'rail' | 'settings' }) {
  const hosts = useHostState().data?.hosts ?? [];
  const remote = useRemoteHost();
  const { labels } = useRailMode();
  const { choose, addHost, dialogs } = useHostSwitch();
  if (!hostsAvailable() || (place === 'rail' && hosts.length === 0)) return null;
  const name = remote?.name ?? THIS_MAC;
  const shown = remote?.url ?? null;
  const mark = (url: string | null) =>
    url === shown ? <IconCheck size={14} aria-hidden /> : <span style={{ width: 14 }} />;
  const target =
    place === 'settings' ? (
      <Button variant="default" rightSection={<IconChevronDown size={14} />}>
        {name}
      </Button>
    ) : (
      <UnstyledButton
        className={classes['item']}
        data-rail-item
        data-labelled={labels ? '' : undefined}
        aria-label={`Host: ${name}`}
      >
        <IconDeviceDesktop size={18} stroke={1.6} aria-hidden />
        {labels ? <span className={classes['label']}>{name}</span> : null}
      </UnstyledButton>
    );
  return (
    <>
      <Menu
        position={place === 'rail' ? (labels ? 'top-start' : 'right-end') : 'bottom-start'}
        width={240}
        withinPortal
      >
        <Menu.Target>
          {place === 'rail' ? (
            <Tooltip label={name} position="right" disabled={labels}>
              {target}
            </Tooltip>
          ) : (
            target
          )}
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Show</Menu.Label>
          <Menu.Item
            leftSection={mark(null)}
            onClick={() => {
              choose(null, THIS_MAC);
            }}
          >
            {THIS_MAC}
          </Menu.Item>
          {hosts.map((host) => (
            <Menu.Item
              key={host.url}
              leftSection={mark(host.url)}
              rightSection={
                host.paired ? null : (
                  <Text size="xs" c="yellow">
                    Pair Again
                  </Text>
                )
              }
              onClick={() => {
                choose(host.url, host.name);
              }}
            >
              {host.name}
            </Menu.Item>
          ))}
          <Menu.Divider />
          <Menu.Item leftSection={<IconPlus size={14} aria-hidden />} onClick={addHost}>
            Add Host
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {dialogs}
    </>
  );
}
