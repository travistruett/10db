import { AccountSignInPage, type AccountDto } from '@10db/contracts';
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
import type { ReactNode } from 'react';
import { IconCheck, IconCopy, IconRefresh, IconTerminal2 } from '@tabler/icons-react';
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
  const { agent } = account;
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
          {agent?.signInPage === AccountSignInPage.AgentOpens
            ? `The sign-in page opens in a browser on ${host.name}. Finish it there (Screen Sharing), or over ssh open the link ${agent.label} prints in this Mac's browser.`
            : `The sign-in page opens in a browser on ${host.name}. Finish it there (Screen Sharing).`}
        </Text>
      )}
      {agent?.signInPage === AccountSignInPage.AppOpens ? (
        <Text size="sm">
          Sign-in asks which workspace to use. Pick the one whose plan should pay for this
          account&apos;s work.
        </Text>
      ) : null}
      <Text size="sm">3. Check sign-in</Text>
    </Stack>
  );
}

/** An icon button with its name as a tooltip. */
function IconAction({
  label,
  icon,
  onClick,
  expanded,
}: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly expanded?: boolean;
}) {
  return (
    <Tooltip label={label} withArrow>
      <ActionIcon
        variant="default"
        size={36}
        aria-label={label}
        {...(expanded === undefined ? {} : { 'aria-expanded': expanded })}
        onClick={onClick}
      >
        {icon}
      </ActionIcon>
    </Tooltip>
  );
}

/**
 * How to sign a subscription in: Connect, with the Terminal steps and the check as icon buttons on its line.
 * The check's result is `IdentityCheck`'s. In a window showing another Mac, an account whose page the app
 * can't open gets the Terminal steps alone: its Connect would open a browser on that Mac's screen, where
 * nobody here sees it.
 */
export function SignInSteps({
  account,
  onConnected,
  onCheck,
}: {
  readonly account: AccountDto;
  /** The account's browser sign-in finished. */
  readonly onConnected: () => void;
  /** Runs the identity check. */
  readonly onCheck: () => void;
}) {
  const [terminal, { toggle }] = useDisclosure(false);
  const host = useRemoteHost();
  if (host !== null && account.agent?.signInPage !== AccountSignInPage.AppOpens)
    return (
      <Stack gap="xs">
        <TerminalSteps account={account} host={host} />
        <Button variant="default" style={{ alignSelf: 'flex-start' }} onClick={onCheck}>
          Check sign-in
        </Button>
      </Stack>
    );
  return (
    <Stack gap="xs">
      <ConnectAccount
        account={account}
        onConnected={onConnected}
        beside={
          <>
            <IconAction
              label="Sign In from Terminal Instead"
              icon={<IconTerminal2 size={18} stroke={1.5} />}
              expanded={terminal}
              onClick={toggle}
            />
            <IconAction
              label="Check sign-in"
              icon={<IconRefresh size={18} stroke={1.5} />}
              onClick={onCheck}
            />
          </>
        }
      />
      <Collapse expanded={terminal}>
        {terminal ? <TerminalSteps account={account} host={host} /> : null}
      </Collapse>
    </Stack>
  );
}
