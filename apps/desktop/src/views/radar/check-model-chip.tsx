import type { AccountId, Effort, ProjectId } from '@10db/contracts';
import { Button, Menu, Text } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';
import { useState } from 'react';
import {
  effortLabel,
  effortRun,
  effortsOf,
  chipLabel,
  nameOf,
  splitModels,
} from '../../conversation/model-menu-options';
import { useAccounts } from '../../daemon/account-queries';
import { useAccountsChatModels } from '../../daemon/chat-queries';
import { useModels } from '../../daemon/model-queries';
import { RadarModelChip } from './radar-model-chip';

/** The model, effort and account a check is launched on; null is the resolved account's default. */
export interface CheckPick {
  readonly accountId: AccountId;
  readonly model: string | null;
  readonly effort: Effort | null;
}

/** An item's value: a model id may be offered by more than one account, so the account leads. */
const SEP = '\u0000';

const AUTOMATIC = '';

/**
 * The model chip of the Check box. One check is one run on one account, so the menu lists every connected
 * account's models under the account's name and a pick on another account sends the run there; the default
 * stays the account the daemon resolves. With one account it is the plain chip.
 */
export function CheckModelChip({
  projectId,
  accountId,
  pick,
  onPick,
}: {
  readonly projectId: ProjectId | null;
  /** The account the run resolves to; its default is the chip's default. */
  readonly accountId: AccountId | null;
  readonly pick: CheckPick | null;
  readonly onPick: (pick: CheckPick | null) => void;
}) {
  const accounts = useAccounts();
  const connected = (accounts.data ?? []).filter((account) => !account.archived);
  const lists = useAccountsChatModels(
    projectId,
    connected.map((account) => account.id),
  );
  const rows = useModels(null);
  const [opened, setOpened] = useState(false);
  if (connected.length < 2) {
    return (
      <RadarModelChip
        projectId={projectId}
        accountId={accountId}
        model={pick?.model ?? null}
        effort={pick?.effort ?? null}
        onPick={(model, effort) => {
          if (accountId !== null) onPick({ accountId, model, effort });
        }}
      />
    );
  }
  const groups = connected.flatMap((account, index) => {
    const data = lists[index]?.data;
    return data === undefined || data.offered.length === 0
      ? []
      : [{ account, offered: data.offered, default: data.default }];
  });
  if (groups.length === 0) return null;
  // The account the run resolves to leads: its models are the defaults.
  groups.sort((a, b) => Number(b.account.id === accountId) - Number(a.account.id === accountId));
  const known = new Map((rows.data ?? []).map((row) => [row.model, row]));
  const inAccount = pick?.accountId ?? accountId;
  const own = groups.find((g) => g.account.id === inAccount) ?? groups[0];
  const inUse = pick?.model ?? own?.default ?? null;
  const efforts = effortsOf(inUse, known);
  const runs = effortRun(inUse, pick?.effort ?? null, known);
  const several = groups.length > 1;
  const ownLabel = own?.account.label ?? '';
  const choose = (value: string): void => {
    setOpened(false);
    const [acct, model] = value.split(SEP);
    const group = groups.find((g) => g.account.id === acct);
    if (group === undefined || model === undefined) return;
    const back = group.account.id === accountId && model === group.default;
    // The effort stays while the new model offers it, else the model's own.
    const kept =
      pick !== null &&
      pick.effort !== null &&
      (known.size === 0 || effortsOf(model, known).includes(pick.effort));
    onPick(
      back && !kept
        ? null
        : {
            accountId: group.account.id,
            model: back ? null : model,
            effort: kept ? pick.effort : null,
          },
    );
  };
  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      position="top-start"
      width={260}
      withinPortal
      closeOnItemClick={false}
    >
      <Menu.Target>
        <Button
          variant="subtle"
          color="gray"
          size="compact-sm"
          aria-label="Model and effort"
          rightSection={<IconChevronDown size={12} stroke={1.5} />}
        >
          {chipLabel(inUse, pick?.effort ?? null, known)}
          {several ? ` · ${ownLabel}` : ''}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.RadioGroup
          value={inUse === null ? '' : `${inAccount ?? ''}${SEP}${inUse}`}
          onChange={choose}
        >
          {groups.map((group) => {
            const { main, more } = splitModels(
              group.offered,
              group.account.id === inAccount ? inUse : null,
            );
            const item = (model: string) => (
              <Menu.RadioItem key={model} value={`${group.account.id}${SEP}${model}`}>
                {group.account.id === accountId && model === group.default
                  ? `${nameOf(model, known)} (default)`
                  : nameOf(model, known)}
              </Menu.RadioItem>
            );
            return (
              <div key={group.account.id}>
                <Menu.Label>{group.account.label}</Menu.Label>
                {main.map(item)}
                {more.length === 0 ? null : (
                  <Menu.Sub openDelay={80} closeDelay={150}>
                    <Menu.Sub.Target>
                      <Menu.Sub.Item>More Models</Menu.Sub.Item>
                    </Menu.Sub.Target>
                    <Menu.Sub.Dropdown mah={320} style={{ overflowY: 'auto' }}>
                      <Menu.RadioGroup
                        value={`${inAccount ?? ''}${SEP}${inUse ?? ''}`}
                        onChange={choose}
                      >
                        {more.map(item)}
                      </Menu.RadioGroup>
                    </Menu.Sub.Dropdown>
                  </Menu.Sub>
                )}
              </div>
            );
          })}
        </Menu.RadioGroup>
        <Menu.Divider />
        <Menu.Sub openDelay={80} closeDelay={150}>
          <Menu.Sub.Target>
            <Menu.Sub.Item
              disabled={efforts.length === 0}
              rightSection={
                <Text size="xs" c="dimmed">
                  {runs === null ? 'Automatic' : effortLabel(runs)}
                </Text>
              }
            >
              Effort
            </Menu.Sub.Item>
          </Menu.Sub.Target>
          <Menu.Sub.Dropdown>
            <Menu.RadioGroup
              value={runs ?? AUTOMATIC}
              onChange={(value) => {
                setOpened(false);
                const next = efforts.find((e) => e === value) ?? null;
                if (inAccount !== null)
                  onPick({ accountId: inAccount, model: pick?.model ?? null, effort: next });
              }}
            >
              <Menu.RadioItem value={AUTOMATIC}>Automatic</Menu.RadioItem>
              {efforts.map((e) => (
                <Menu.RadioItem key={e} value={e}>
                  {effortLabel(e)}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Sub.Dropdown>
        </Menu.Sub>
      </Menu.Dropdown>
    </Menu>
  );
}
