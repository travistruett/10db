import {
  accountDisplayName,
  needsSecret,
  harnessesOf,
  signsInWithLogin,
  type AccountDto,
  type AccountId,
} from '@10db/contracts';
import { Badge, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useCallback, useEffect, useRef } from 'react';
import { useAccounts, useCheckAccountIdentity } from '../../../daemon/account-queries';
import { useJudgeStatus } from '../../../daemon/judge-queries';
import { useProjects } from '../../../daemon/queries';
import { SurfaceDrawer } from '../../../shell/surface-drawer';
import { ACCOUNT_KIND_LABEL } from '../account-kind-label';
import { AccountBalance } from './account-balance';
import { AccountPause } from './account-pause';
import { ArchiveAccount } from './archive-account';
import { ConnectAccount } from './connect-account';
import { EditAccountForm } from './edit-account-form';
import { IdentityCheck } from './identity-check';
import { SecretForm } from './secret-form';
import { TestAccount } from './test-account';
import { accountUsedBy, harnessLine, usedByText } from './used-by';
import { UsageByProject } from './usage-by-project';

/** A badge is never cut to its first letters, as the Factory's state badges aren't. */
export const WHOLE_BADGE = {
  style: { minWidth: 'max-content' },
  styles: { label: { overflow: 'visible', textOverflow: 'clip' } },
} as const;

function noop() {
  // No caller needs to know.
}

/** What the first section is about: a login, a stored secret, or the identity a profile runs as. */
function sectionTitle(account: AccountDto): string {
  if (signsInWithLogin(account.kind)) return 'Sign-In';
  return needsSecret(account.kind, account.settings) ? 'Secret' : 'Identity';
}

function AccountDrawerBody({
  account,
  onClose,
  onArchived,
}: {
  readonly account: AccountDto;
  readonly onClose: () => void;
  readonly onArchived: () => void;
}) {
  // Each finished browser sign-in, and each click on the steps' check, runs the identity check once.
  const check = useCheckAccountIdentity();
  const { mutate: runCheck } = check;
  const onConnected = useCallback(() => {
    runCheck(account.id);
  }, [runCheck, account.id]);
  const projects = useProjects();
  const judge = useJudgeStatus();
  const agents = harnessesOf(account.kind).length > 0;
  // The sign-in steps carry the check's button on Connect's line.
  const signInSteps = signsInWithLogin(account.kind) && !account.archived;
  // What the last check saw, else the login confirmed before it.
  const signedIn =
    check.data === undefined ? account.expectedIdentity !== null : check.data.email !== null;
  return (
    <Stack gap="lg">
      <Stack gap={6}>
        {/* The kind and Default repeat the table's row for the eye; the drawer's name is the title alone. */}
        <Group gap="xs" aria-hidden>
          <Badge size="sm" variant="light" color="gray" {...WHOLE_BADGE}>
            {ACCOUNT_KIND_LABEL[account.kind]}
          </Badge>
          {account.isDefault ? (
            <Badge size="sm" variant="light" color="gray" {...WHOLE_BADGE}>
              Default
            </Badge>
          ) : null}
        </Group>
        <Text size="xs" c="dimmed">
          {usedByText(accountUsedBy(account, projects.data ?? [], judge.data))}
        </Text>
        {agents ? null : (
          <Text size="xs" c="dimmed">
            {harnessLine(account)}
          </Text>
        )}
      </Stack>
      {account.archived || !agents ? null : <AccountPause account={account} />}
      <Stack gap="xs">
        <Title order={4}>{sectionTitle(account)}</Title>
        {signInSteps ? (
          <ConnectAccount
            account={account}
            onConnected={onConnected}
            signedIn={signedIn}
            beside={
              <Button variant="default" onClick={onConnected}>
                Check Sign-In
              </Button>
            }
          />
        ) : null}
        {needsSecret(account.kind, account.settings) ? <SecretForm account={account} /> : null}
        {agents ? (
          <IdentityCheck account={account} check={check} withButton={!signInSteps} />
        ) : account.archived ? null : (
          <TestAccount account={account} />
        )}
      </Stack>
      <AccountBalance account={account} />
      <Stack gap="xs">
        <Title order={4}>Usage This Month</Title>
        <UsageByProject account={account} />
      </Stack>
      {account.archived ? null : (
        <>
          <Stack gap="xs">
            <Title order={4}>Settings</Title>
            <EditAccountForm account={account} />
          </Stack>
          {/* The button says what it does, so the section has no heading of its own. */}
          <Stack gap="xs">
            <ArchiveAccount
              account={account}
              onArchived={() => {
                onArchived();
                onClose();
              }}
            />
          </Stack>
        </>
      )}
    </Stack>
  );
}

/**
 * One account's identity, sign-in, usage, settings and archive, in the content's slide-out drawer. The body
 * is keyed by account so a check made for another account never carries over.
 */
export function AccountDrawer({
  accountId,
  opened,
  onClose,
  onClosed,
  onArchived,
}: {
  readonly accountId: AccountId | null;
  readonly opened: boolean;
  readonly onClose: () => void;
  /** Called once it has closed, after the drawer has returned focus to its opener. */
  readonly onClosed?: () => void;
  /** Called when the account has been archived, just before the drawer closes. */
  readonly onArchived?: () => void;
}) {
  const accounts = useAccounts();
  const account = accounts.data?.find((a) => a.id === accountId);
  // The drawer returns focus in its own effect's cleanup, which runs before this effect, so a caller's
  // focus move here wins.
  const wasOpen = useRef(opened);
  useEffect(() => {
    if (wasOpen.current && !opened) onClosed?.();
    wasOpen.current = opened;
  }, [opened, onClosed]);
  const name = account ? accountDisplayName(account) : 'Account';
  return (
    <SurfaceDrawer
      opened={opened}
      onClose={onClose}
      label={name}
      // The title is the label alone: the identity is in the table's row and the drawer's sign-in.
      title={account?.label ?? 'Account'}
      {...(account ? { showing: account.id } : {})}
      // A sign-in under way and a typed secret live only while it is open.
      closeOnClickOutside={false}
    >
      {account ? (
        <AccountDrawerBody
          key={account.id}
          account={account}
          onClose={onClose}
          onArchived={onArchived ?? noop}
        />
      ) : (
        <Text c="dimmed">This account is no longer listed.</Text>
      )}
    </SurfaceDrawer>
  );
}
