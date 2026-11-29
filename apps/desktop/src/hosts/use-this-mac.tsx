import { Button, type ButtonProps } from '@mantine/core';
import { useState } from 'react';
import { selectHost } from './host-store';

/** Use This Mac: the window goes back to this Mac's own daemon, and the host's entry stays for later. */
export function UseThisMac({
  onError,
  ...button
}: { readonly onError: (reason: string) => void } & Pick<ButtonProps, 'size' | 'variant'>) {
  const [leaving, setLeaving] = useState(false);
  return (
    <Button
      variant="default"
      {...button}
      loading={leaving}
      onClick={() => {
        setLeaving(true);
        selectHost(null).catch((error: unknown) => {
          setLeaving(false);
          onError(error instanceof Error ? error.message : String(error));
        });
      }}
    >
      Use This Mac
    </Button>
  );
}
