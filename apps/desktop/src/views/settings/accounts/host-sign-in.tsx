import { Button, Code, CopyButton, Group, Stack, Text } from '@mantine/core';
import type { HostRef } from '../../../daemon/connection';

const WRAP = { overflowWrap: 'anywhere' } as const;

/** The port a ChatGPT plan's sign-in page calls back on, on the Mac whose daemon started the sign-in. */
const CODEX_CALLBACK_PORT = 1455;

/**
 * Brings the host's callback port to this Mac over Remote Login, so the page can finish in this Mac's
 * browser. The host is its tailnet name: `host.name` is only a label.
 */
function forwardCommand(host: HostRef): string {
  const port = String(CODEX_CALLBACK_PORT);
  return `ssh -N -L ${port}:localhost:${port} ${new URL(host.url).hostname}`;
}

/** The forwarding command, with the setting it needs on the host. */
function ForwardCommand({ host }: { readonly host: HostRef }) {
  const command = forwardCommand(host);
  return (
    <Stack gap={4} style={{ alignSelf: 'stretch' }}>
      <Group gap="xs" wrap="nowrap" align="center">
        <Code block style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          {command}
        </Code>
        <CopyButton value={command}>
          {({ copied, copy }) => (
            <Button size="compact-sm" variant="default" onClick={copy}>
              {copied ? 'Copied' : 'Copy Command'}
            </Button>
          )}
        </CopyButton>
      </Group>
      <Text size="xs" c="dimmed" style={WRAP}>
        Needs Remote Login turned on in {host.name}&apos;s System Settings › Sharing.
      </Text>
    </Stack>
  );
}

/**
 * A ChatGPT plan's sign-in from a window showing another Mac, before it starts: the page calls back to
 * the host, so it is finished on the host's screen or in this Mac's browser with the port forwarded.
 * Nothing opens by itself.
 */
export function HostCodexSteps({ host }: { readonly host: HostRef }) {
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" fw={500} style={WRAP}>
        Sign in on {host.name}
      </Text>
      <Text size="sm" style={WRAP}>
        Use Screen Sharing and press Connect in 10db on {host.name}. Or finish in this Mac&apos;s
        browser:
      </Text>
      <Text size="sm" style={WRAP}>
        1. In Terminal on this Mac, run this and leave it running.
      </Text>
      <ForwardCommand host={host} />
      <Text size="sm" style={WRAP}>
        2. Press Connect, then Copy Sign-In Link and open it in this Mac&apos;s browser.
      </Text>
    </Stack>
  );
}

/** The same sign-in once it waits: the link to finish it here, or the host's screen. */
export function HostCodexWaiting({
  host,
  link,
}: {
  readonly host: HostRef;
  /** The page the sign-in waits on; null when another window, or a drawer since closed, started it. */
  readonly link: string | null;
}) {
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" style={WRAP}>
        {link === null
          ? `Waiting for you to sign in on ${host.name}. Finish it on ${host.name}'s screen, or Cancel and press Connect here for a link to open in this Mac's browser.`
          : `Waiting for you to sign in on ${host.name}. Open the link in this Mac's browser while the command runs. This page updates when you are done.`}
      </Text>
      {link === null ? null : (
        <>
          <ForwardCommand host={host} />
          <CopyButton value={link}>
            {({ copied, copy }) => (
              <Button onClick={copy}>{copied ? 'Copied' : 'Copy Sign-In Link'}</Button>
            )}
          </CopyButton>
        </>
      )}
    </Stack>
  );
}
