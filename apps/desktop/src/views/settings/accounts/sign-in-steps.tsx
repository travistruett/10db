import { AccountKind, type AccountDto } from '@10db/contracts';
import {
  ActionIcon,
  Button,
  Code,
  Collapse,
  CopyButton,
  Group,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useAccountSignIn } from '../../../daemon/account-queries';
import type { HostRef } from '../../../daemon/connection';
import { useRemoteHost } from '../../../hosts/remote-host';
import { ConnectAccount } from './connect-account';

/**
 * The Terminal steps: sign in with the unmodified `claude` or `codex`, then check. In a window showing
 * another Mac they run on that Mac, whose browser the sign-in opens.
 */
function TerminalSteps({
  account,
  host,
}: {
  readonly account: AccountDto;
  readonly host: HostRef | null;
}) {
  const signIn = useAccountSignIn(account.id, true);
  const isCodex = account.kind === AccountKind.CodexSignin;
  return (
    <Stack gap="xs">
      {host === null ? null : (
        <Text size="sm" fw={500}>
          Run these in a terminal on {host.name}
        </Text>
      )}
      {account.isDefault ? (
        <Text size="sm" c="dimmed">
          This is the login 10db already uses. The command below switches it to another login.
        </Text>
      ) : null}
      <Text size="sm">{host === null ? '1. In Terminal, run' : '1. Run'}</Text>
      {signIn.isPending ? (
        <Text size="sm" c="dimmed">
          Loading the command…
        </Text>
      ) : signIn.isError ? (
        <Text size="sm" c="red">
          {signIn.error.message}
        </Text>
      ) : (
        <Group gap="xs" wrap="nowrap" align="center">
          <Code block style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {signIn.data.command}
          </Code>
          <CopyButton value={signIn.data.command}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? 'Copied' : 'Copy command'} withArrow>
                <ActionIcon
                  variant="subtle"
                  color={copied ? 'green' : 'gray'}
                  aria-label={copied ? 'Copied' : 'Copy command'}
                  onClick={copy}
                >
                  {copied ? (
                    <IconCheck size={16} stroke={1.5} />
                  ) : (
                    <IconCopy size={16} stroke={1.5} />
                  )}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        </Group>
      )}
      <Text size="sm">2. Sign in as the email this account should use</Text>
      {host === null ? null : (
        <Text size="sm" c="dimmed">
          {isCodex
            ? `The sign-in page opens in a browser on ${host.name}. Finish it there (Screen Sharing).`
            : `The sign-in page opens in a browser on ${host.name}. Finish it there (Screen Sharing), or over ssh open the link Claude Code prints in this Mac's browser.`}
        </Text>
      )}
      {isCodex ? (
        <Text size="sm">
          Sign-in asks which workspace to use. Pick the one whose plan should pay for this
          account&apos;s work.
        </Text>
      ) : null}
      <Text size="sm">3. Check sign-in</Text>
    </Stack>
  );
}

/**
 * How to sign a subscription in: Connect, with the Terminal steps behind a fallback. The check itself is
 * `IdentityCheck`. In a window showing another Mac a Claude plan gets the Terminal steps alone: its
 * Connect would open a browser on that Mac's screen, where nobody here sees it.
 */
export function SignInSteps({
  account,
  onConnected,
}: {
  readonly account: AccountDto;
  /** The account's browser sign-in finished. */
  readonly onConnected: () => void;
}) {
  const [terminal, { toggle }] = useDisclosure(false);
  const host = useRemoteHost();
  if (host !== null && account.kind === AccountKind.ClaudeSubscription)
    return <TerminalSteps account={account} host={host} />;
  return (
    <Stack gap="xs">
      <ConnectAccount account={account} onConnected={onConnected} />
      <Button
        variant="subtle"
        size="compact-sm"
        style={{ alignSelf: 'flex-start' }}
        aria-expanded={terminal}
        onClick={toggle}
      >
        Sign In from Terminal Instead
      </Button>
      <Collapse expanded={terminal}>
        {terminal ? <TerminalSteps account={account} host={host} /> : null}
      </Collapse>
    </Stack>
  );
}
