import {
  AccountKind,
  harnessesOf,
  runsDecisions,
  type AccountDto,
  type AccountId,
} from '@10db/contracts';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  Progress,
  Skeleton,
  Stack,
  Table,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useSearch } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { useAccountPauses, useAccounts, useAccountUsage } from '../../../daemon/account-queries';
import { useJudgeStatus } from '../../../daemon/judge-queries';
import { useProjects } from '../../../daemon/queries';
import { CountBadge } from '../../../shell/count-badge';
import { ACCOUNT_KIND_LABEL } from '../account-kind-label';
import { AccountDrawer } from './account-drawer';
import { AccountPause, REASON_LABEL } from './account-pause';
import { AddAccountModal } from './add-account-modal';
import { ConnectionStatus, ConnectionTone } from '../connection-status';
import { settingsSearch } from '../focus-target';
import { MARK_OF_KIND, RowMarkIcon } from '../row-mark';
import { ACCOUNT_STATUS_LABEL, AccountStatus, accountStatus } from './account-status';
import { capShare, formatTokens, formatUsd } from './usage-text';
import { accountUsedBy, decisionsLine, harnessLine, usedByCount, usedByText } from './used-by';
import { RaisedPanel } from '../../../shell/raised-panel';
import { PageLoading, PageLoadingShape } from '../../../shell/page-loading';
import { SettingsSectionKey } from '../sections';
import { SettingsPageHeader } from '../settings-page';

/** The same tones Overview's account rows use: ready works, anything missing needs the builder, archived is off. */
const STATUS_TONE: Readonly<Record<AccountStatus, ConnectionTone>> = {
  [AccountStatus.Ready]: ConnectionTone.Works,
  [AccountStatus.NeedsSignIn]: ConnectionTone.NeedsYou,
  [AccountStatus.NeedsSecret]: ConnectionTone.NeedsYou,
  [AccountStatus.Archived]: ConnectionTone.Off,
};

const NO_WRAP = { whiteSpace: 'nowrap' } as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** An identity as the table shows it: "email · id" without the id, which the drawer still shows whole. */
function shownIdentity(identity: string): string {
  return identity
    .split(' · ')
    .filter((part) => !UUID.test(part.trim()))
    .join(' · ');
}
/** A badge is never cut to its first letters, as the Factory's state badges aren't. */
const WHOLE_BADGE = {
  style: { minWidth: 'max-content' },
  styles: { label: { overflow: 'visible', textOverflow: 'clip' } },
} as const;

function UsageCell({ account }: { readonly account: AccountDto }) {
  const usage = useAccountUsage(account.id);
  if (usage.isPending) return <Skeleton h={20} w={96} role="status" aria-label="Loading usage" />;
  if (usage.isError)
    return (
      <Text size="sm" c="dimmed">
        Usage unavailable
      </Text>
    );
  const { total, monthlyCapUsd } = usage.data;
  if (total.costUsd === null)
    return <Text size="sm">{formatTokens(total.tokensIn + total.tokensOut)} tokens</Text>;
  const share = capShare(usage.data);
  if (monthlyCapUsd === null || share === null)
    return <Text size="sm">{formatUsd(total.costUsd)}</Text>;
  return (
    <Stack gap={4}>
      <Text size="sm">
        {formatUsd(total.costUsd)} of {formatUsd(monthlyCapUsd)}
      </Text>
      <Progress
        size="sm"
        value={Math.min(share.pct, 100)}
        color={share.reached ? 'orange' : 'blue'}
        aria-label={`${account.label} spend against its cap`}
      />
    </Stack>
  );
}

function AccountRow({
  account,
  usedBy,
  onOpen,
}: {
  readonly account: AccountDto;
  readonly usedBy: readonly string[];
  readonly onOpen: (account: AccountDto) => void;
}) {
  const status = accountStatus(account);
  const decisions = decisionsLine(account);
  const pause = useAccountPauses().data?.find((p) => p.accountId === account.id);
  return (
    <Table.Tr>
      <Table.Td>
        <Stack gap={2}>
          <Group gap="xs" wrap="nowrap">
            <RowMarkIcon mark={MARK_OF_KIND[account.kind]} />
            <UnstyledButton
              aria-label={`Open ${account.label}`}
              onClick={() => {
                onOpen(account);
              }}
            >
              <Text size="sm" fw={500} style={NO_WRAP}>
                {account.label}
              </Text>
            </UnstyledButton>
            {account.isDefault ? (
              <Badge size="sm" variant="light" color="gray" {...WHOLE_BADGE}>
                Default
              </Badge>
            ) : null}
          </Group>
          {harnessesOf(account.kind).length > 0 && account.kind !== AccountKind.OpenRouter ? (
            <Text
              size="xs"
              c="dimmed"
              style={NO_WRAP}
              title={account.expectedIdentity ?? undefined}
            >
              {account.expectedIdentity === null
                ? 'No identity yet'
                : shownIdentity(account.expectedIdentity)}
            </Text>
          ) : null}
          {account.archived || harnessesOf(account.kind).length === 0 ? null : (
            <AccountPause account={account} />
          )}
        </Stack>
      </Table.Td>
      <Table.Td>
        <Text size="sm" style={NO_WRAP}>
          {ACCOUNT_KIND_LABEL[account.kind]}
        </Text>
        <Text size="xs" c="dimmed" style={NO_WRAP}>
          {harnessesOf(account.kind).length === 0 ? 'No harness yet' : harnessLine(account)}
        </Text>
      </Table.Td>
      <Table.Td>
        <Tooltip label={usedByText(usedBy)} multiline maw={320} withArrow>
          <Text size="sm" {...(usedBy.length === 0 ? { c: 'dimmed' } : {})} style={NO_WRAP}>
            {usedByCount(usedBy)}
          </Text>
        </Tooltip>
      </Table.Td>
      <Table.Td>
        <Tooltip label={decisions.tooltip} multiline maw={320} withArrow>
          <Text size="sm" {...(runsDecisions(account.kind) ? {} : { c: 'dimmed' })} style={NO_WRAP}>
            {decisions.cell}
          </Text>
        </Tooltip>
      </Table.Td>
      <Table.Td>
        {pause && status === AccountStatus.Ready ? (
          <ConnectionStatus tone={ConnectionTone.NeedsYou} label={REASON_LABEL[pause.reason]} />
        ) : (
          <ConnectionStatus tone={STATUS_TONE[status]} label={ACCOUNT_STATUS_LABEL[status]} />
        )}
      </Table.Td>
      <Table.Td ta="right">
        <UsageCell account={account} />
      </Table.Td>
    </Table.Tr>
  );
}

function ArchivedList({ accounts }: { readonly accounts: readonly AccountDto[] }) {
  return (
    <Accordion variant="contained">
      <Accordion.Item value="archived">
        <Accordion.Control>
          <Group gap="xs">
            Archived
            <CountBadge count={accounts.length} />
          </Group>
        </Accordion.Control>
        <Accordion.Panel>
          <Stack gap="xs">
            {accounts.map((a) => (
              <Group key={a.id} justify="space-between">
                <Text size="sm">{a.label}</Text>
                <Text size="sm" c="dimmed">
                  {ACCOUNT_KIND_LABEL[a.kind]}
                </Text>
              </Group>
            ))}
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

/** The app-wide accounts: identity, kind, status and this month's usage. */
export function AccountsSection() {
  const [selected, setSelected] = useState<AccountId | null>(null);
  const [opened, setOpened] = useState(false);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  // The Create button that opened a new account's drawer is gone by the time the drawer closes, so
  // Mantine has nothing to return focus to.
  const returnToAdd = useRef(false);
  const accounts = useAccounts();
  const projects = useProjects();
  const judge = useJudgeStatus();
  // `?focus=<account id>` opens that account's drawer, so a link from another page lands on it.
  const focus = settingsSearch(useSearch({ strict: false })).focus;
  const named = focus === undefined ? undefined : accounts.data?.find((a) => a.id === focus);
  // Closing the drawer the address opened must not open it again, so the closed account is remembered.
  const [dismissed, setDismissed] = useState<AccountId | null>(null);
  const focusOpen = named !== undefined && dismissed !== named.id;
  const header = (
    <SettingsPageHeader
      sectionKey={SettingsSectionKey.Accounts}
      actions={
        <Button
          ref={addButton}
          leftSection={<IconPlus size={16} stroke={1.5} />}
          onClick={() => {
            setAdding(true);
          }}
        >
          Add Account
        </Button>
      }
    />
  );
  if (accounts.isPending)
    return (
      <>
        {header}
        <PageLoading
          shape={PageLoadingShape.Table}
          label="Reading the accounts"
          columns={['Account', 'Kind', 'Used By', 'Decisions', 'Status', 'This Month'].map(
            (title) => ({ title }),
          )}
          minWidth={860}
          rows={2}
          cellLines={2}
          verticalSpacing="sm"
        />
      </>
    );
  // A failed background refetch also sets isError while the last list is still here; that must not
  // replace the table, the open drawer and an edit in progress.
  if (accounts.data === undefined)
    return (
      <>
        {header}
        <Text c="red">Accounts could not be loaded. Check that the daemon is running.</Text>
      </>
    );
  const live = accounts.data.filter((a) => !a.archived);
  const archived = accounts.data.filter((a) => a.archived);
  return (
    <Stack>
      {header}
      {accounts.isError ? (
        <Alert color="red" role="alert">
          Accounts could not be loaded. Check that the daemon is running.
        </Alert>
      ) : null}
      {/* No column wraps: the table scrolls sideways before a name or status breaks. Usage sits right like any number. */}
      <RaisedPanel>
        <Table.ScrollContainer minWidth={860}>
          <Table aria-label="Accounts" verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Account</Table.Th>
                <Table.Th>Kind</Table.Th>
                <Table.Th>Used By</Table.Th>
                <Table.Th>Decisions</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th w={200} ta="right">
                  This Month
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {live.map((a) => (
                <AccountRow
                  key={a.id}
                  account={a}
                  usedBy={accountUsedBy(a, projects.data ?? [], judge.data)}
                  onOpen={(account) => {
                    returnToAdd.current = false;
                    setSelected(account.id);
                    setOpened(true);
                  }}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </RaisedPanel>
      {archived.length > 0 ? <ArchivedList accounts={archived} /> : null}
      <AddAccountModal
        opened={adding}
        onClose={() => {
          setAdding(false);
        }}
        onCreated={(id) => {
          returnToAdd.current = true;
          setSelected(id);
          setOpened(true);
        }}
      />
      <AccountDrawer
        accountId={selected ?? (focusOpen ? named.id : null)}
        opened={opened || focusOpen}
        onClose={() => {
          setOpened(false);
          if (named !== undefined) setDismissed(named.id);
        }}
        onArchived={() => {
          // The row that opened the drawer moves to Archived, so the drawer has nothing to return focus to.
          returnToAdd.current = true;
        }}
        onClosed={() => {
          if (!returnToAdd.current) return;
          returnToAdd.current = false;
          addButton.current?.focus();
        }}
      />
    </Stack>
  );
}
