import {
  AccountId,
  AccountKind,
  decidesInSession,
  PLAN_LOGIN_DECIDES_IN_SESSION,
  runsDecisions,
  type AccountDto,
  type JudgeStatusDto,
} from '@10db/contracts';
import { Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useAccounts } from '../../daemon/account-queries';
import { DaemonRequestError } from '../../daemon/client';
import { usePatchJudge } from '../../daemon/judge-queries';
import { AccountSelect } from './account-select';
import { AccountStatus, accountStatus } from './accounts/account-status';
import { AddAccountModal } from './accounts/add-account-modal';
import { cantRunDecisions } from './accounts/used-by';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { useFocusTarget } from './focus-target';
import { SettingsSectionKey } from './sections';
import { ControlLoading } from '../../shell/page-loading';
import { HelpText } from './help-hint';
import { SettingRow } from './setting-row';

function AccountLink({
  account,
  children,
}: {
  readonly account: NonNullable<JudgeStatusDto['account']>;
  readonly children: string;
}) {
  return (
    <Anchor
      size="xs"
      renderRoot={(props) => (
        <Link
          {...props}
          to="/settings/$section"
          params={{ section: SettingsSectionKey.Accounts }}
          search={{ focus: account.id }}
        />
      )}
    >
      {children}
    </Anchor>
  );
}

/** A plan login's state as the Decisions account: signed in, it answers in a short session; else rules answer. */
function PlanLoginState({
  account,
  ready,
  off,
}: {
  readonly account: NonNullable<JudgeStatusDto['account']>;
  readonly ready: boolean;
  readonly off: boolean;
}) {
  if (!ready)
    return (
      <Stack gap={2}>
        <ConnectionStatus
          tone={ConnectionTone.NeedsYou}
          label="Not signed in: decisions use 10db’s rules until it is"
        />
        <AccountLink account={account}>Sign In in Accounts</AccountLink>
      </Stack>
    );
  return (
    <Stack gap={2}>
      <Group gap="sm">
        <ConnectionStatus
          tone={off ? ConnectionTone.Off : ConnectionTone.Works}
          label="Signed in: answers each decision in a short session"
        />
        <AccountLink account={account}>View Account</AccountLink>
      </Group>
      {off || !account.fallback ? null : (
        <ConnectionStatus
          tone={ConnectionTone.NeedsYou}
          label={`Decisions are falling back to rules: ${account.fallback}`}
        />
      )}
    </Stack>
  );
}

/** The state of the account that pays for decisions, beside the select. */
function PaidByState({
  account,
  dto,
  off,
}: {
  readonly account: NonNullable<JudgeStatusDto['account']>;
  readonly dto: AccountDto | undefined;
  readonly off: boolean;
}) {
  if (dto !== undefined && decidesInSession(dto.kind))
    return (
      <PlanLoginState
        account={account}
        ready={accountStatus(dto) === AccountStatus.Ready}
        off={off}
      />
    );
  if (account.secretState === 'set')
    return (
      <Stack gap={2}>
        <Group gap="sm">
          <ConnectionStatus
            tone={off ? ConnectionTone.Off : ConnectionTone.Works}
            label={
              account.awsProfile ? `Signs in with AWS profile ${account.awsProfile}` : 'Key set'
            }
          />
          <AccountLink account={account}>View Account</AccountLink>
        </Group>
        {off || !account.fallback ? null : (
          <ConnectionStatus
            tone={ConnectionTone.NeedsYou}
            label={`Decisions are falling back to rules: ${account.fallback}`}
          />
        )}
      </Stack>
    );
  const problem =
    account.secretState === 'changed'
      ? 'Key changed outside 10db: decisions use 10db’s rules until it is set again'
      : 'No key: decisions use 10db’s rules until one is set';
  return (
    <Stack gap={2}>
      <ConnectionStatus tone={ConnectionTone.NeedsYou} label={problem} />
      <AccountLink account={account}>Set the Key Again in Accounts</AccountLink>
    </Stack>
  );
}

/**
 * Which account answers decisions: an OpenRouter, Anthropic API key or Bedrock account through its API, or a Claude or
 * ChatGPT plan login in a short session.
 */
export function PaidBy({
  status,
  disabled,
}: {
  readonly status: JudgeStatusDto;
  readonly disabled: boolean;
}) {
  const accounts = useAccounts();
  const patch = usePatchJudge();
  const { ref } = useFocusTarget<HTMLDivElement>('paid-by');
  const [adding, setAdding] = useState(false);
  const live = (accounts.data ?? []).filter((a) => !a.archived);
  const canDecide = live.some((a) => runsDecisions(a.kind));
  const picked = live.find((a) => a.id === status.config.accountId);
  return (
    <div ref={ref}>
      <SettingRow
        label="Account"
        help={
          <HelpText>
            The account these calls run on and are billed to: OpenRouter, an Anthropic API key,
            Bedrock, or a Claude or ChatGPT plan. On a plan, {PLAN_LOGIN_DECIDES_IN_SESSION}.
          </HelpText>
        }
      >
        {accounts.isPending ? (
          <ControlLoading label="Loading accounts" />
        ) : accounts.data === undefined ? (
          <Text size="sm" c="red" role="alert">
            Accounts could not be loaded. Check that the daemon is running.
          </Text>
        ) : canDecide ? (
          <Stack gap={6}>
            <AccountSelect
              aria-label="Account"
              placeholder="Pick an account"
              accounts={live}
              isDisabled={cantRunDecisions}
              value={status.config.accountId}
              allowDeselect={false}
              disabled={disabled || patch.isPending}
              onChange={(value) => {
                if (value !== null && value !== status.config.accountId)
                  patch.mutate({ accountId: AccountId.parse(value) });
              }}
            />
            {status.account === null ? null : (
              <PaidByState account={status.account} dto={picked} off={status.off} />
            )}
            {patch.isError ? (
              <Text size="xs" c="red" role="alert">
                {patch.error instanceof DaemonRequestError
                  ? patch.error.message
                  : "Couldn't reach the daemon."}
              </Text>
            ) : null}
          </Stack>
        ) : (
          <Stack gap="xs" align="flex-end">
            <Text size="sm">No account can run decisions yet.</Text>
            <Button
              onClick={() => {
                setAdding(true);
              }}
            >
              Add OpenRouter Account
            </Button>
          </Stack>
        )}
      </SettingRow>
      <AddAccountModal
        opened={adding}
        initialKind={AccountKind.OpenRouter}
        onClose={() => {
          setAdding(false);
        }}
        onCreated={() => {
          setAdding(false);
        }}
      />
    </div>
  );
}
