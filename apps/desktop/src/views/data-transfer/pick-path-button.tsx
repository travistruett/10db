import { Button, Group, Popover, Stack, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import { canChooseFolder, chooseFile, chooseFolder } from '../../desktop/choose-folder';
import { useRemoteHost } from '../../hosts/remote-host';

/** What the button asks for. */
const KINDS = {
  folder: { field: 'Folder', placeholder: '/Users/you/Documents', choose: chooseFolder },
  file: {
    field: 'Export file',
    placeholder: '/Users/you/Documents/10db-export.sqlite',
    choose: chooseFile,
  },
} as const;

/**
 * A button that picks a folder or a file for the daemon: the native panel in the app, a typed path in a
 * browser or a window showing another Mac, whose daemon reads its own disk.
 */
export function PickPathButton({
  kind,
  label,
  title,
  submitLabel,
  loading,
  onPick,
}: {
  readonly kind: keyof typeof KINDS;
  readonly label: string;
  /** The native panel's title. */
  readonly title: string;
  /** The typed path's button. */
  readonly submitLabel: string;
  readonly loading: boolean;
  readonly onPick: (path: string) => void;
}) {
  const host = useRemoteHost();
  const [typing, setTyping] = useState(false);
  const [path, setPath] = useState('');
  const [panelError, setPanelError] = useState<string | null>(null);
  const { field, placeholder, choose } = KINDS[kind];
  const send = (picked: string): void => {
    setTyping(false);
    onPick(picked);
  };
  const pick = async (): Promise<void> => {
    setPanelError(null);
    if (!canChooseFolder()) {
      setTyping(true);
      return;
    }
    try {
      const picked = await choose(title);
      if (picked !== null) send(picked);
    } catch (error) {
      setPanelError(
        `Couldn't open the ${kind} panel: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  return (
    <Stack gap={4} align="flex-start">
      <Popover opened={typing} onChange={setTyping} position="bottom-start" trapFocus>
        <Popover.Target>
          <Button
            variant="default"
            size="xs"
            loading={loading}
            onClick={() => {
              void pick();
            }}
          >
            {label}
          </Button>
        </Popover.Target>
        <Popover.Dropdown>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (path.trim() !== '') send(path.trim());
            }}
          >
            <Group gap="xs" align="flex-end" wrap="nowrap">
              <TextInput
                label={field}
                {...(host === null ? {} : { description: `A path on ${host.name}` })}
                placeholder={placeholder}
                size="xs"
                w={300}
                data-autofocus
                value={path}
                onChange={(e) => {
                  setPath(e.currentTarget.value);
                }}
              />
              <Button type="submit" size="xs" disabled={path.trim() === ''}>
                {submitLabel}
              </Button>
            </Group>
          </form>
        </Popover.Dropdown>
      </Popover>
      {panelError === null ? null : (
        <Text size="xs" c="red" role="alert">
          {panelError}
        </Text>
      )}
    </Stack>
  );
}
