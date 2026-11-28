import type { AccountBalanceDto, AccountDto } from '@10db/contracts';
import { Stack, Text, Title } from '@mantine/core';
import { useJudgeStatus } from '../../../daemon/judge-queries';

/** The balance in words: the dollars and when they were read, or why there are none. */
export function balanceText(balance: AccountBalanceDto): string {
  switch (balance.state) {
    case 'reported': {
      const source =
        balance.source === 'credits' ? 'credits left' : "left of this key's spend limit";
      return `$${Math.max(0, balance.remainingUsd).toFixed(2)} ${source}, read ${new Date(balance.readAt).toLocaleString()}`;
    }
    case 'unreported':
      return balance.reason;
    case 'unread':
      return balance.problem ?? 'Not read yet; 10db reads it once an hour.';
  }
}

/**
 * What the account's provider reports as left to spend. Only the account decisions run on is watched, so any
 * other account shows nothing here.
 */
export function AccountBalance({ account }: { readonly account: AccountDto }) {
  const judge = useJudgeStatus();
  const balance =
    judge.data?.account?.id === account.id ? (judge.data.account.balance ?? null) : null;
  if (balance === null) return null;
  return (
    <Stack gap="xs">
      <Title order={4}>Balance</Title>
      <Text size="sm" data-testid="account-balance">
        {balanceText(balance)}
      </Text>
    </Stack>
  );
}
