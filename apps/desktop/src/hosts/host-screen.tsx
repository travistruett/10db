import { Center, MantineProvider, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { cssVariablesResolver, theme } from '../theme';

/** The frame of a screen the window shows in place of the app, which mounts no provider of its own. */
export function HostScreen({ children }: { readonly children: ReactNode }) {
  return (
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="dark"
    >
      <Center h="100dvh" p="lg" data-tauri-drag-region>
        <Stack maw={460} w="100%">
          {children}
        </Stack>
      </Center>
    </MantineProvider>
  );
}
