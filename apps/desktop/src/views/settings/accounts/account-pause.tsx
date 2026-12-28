import { AccountPauseReason, type AccountDto, type AccountPauseDto } from '@10db/contracts';
import { Alert, Badge, Button, Group, Stack, Text } from '@mantine/core';
import { useAccountPauses, useResumeAccount } from '../../../daemon/account-queries';

const MOMENT = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

/** A pause's start or end as the builder reads it, in their own time zone. */
export function formatMoment(iso: string): string {
  return MOMENT.format(new Date(iso));
}

export const REASON_LABEL: Readonly<Record<AccountPauseReason, string>> = {
  [AccountPauseReason.Refused]: 'Sessions Refused',
  [AccountPauseReason.MonthlyCap]: 'Monthly Cap Reached',
  [AccountPauseReason.UsageLimit]: 'Usage Limit Reached',
  [AccountPauseReason.Outage]: 'Unreachable',
};

/** A usage-limit pause ends by itself and offers none; a refused, capped or outage pause is lifted by Resume. */
function canResume(pause: AccountPauseDto): boolean {
  switch (pause.reason) {
    case AccountPauseReason.Refused:
    case AccountPauseReason.MonthlyCap:
    case AccountPauseReason.Outage:
      return true;
    case AccountPauseReason.UsageLimit:
      return false;
  }
}

function endText(pause: AccountPauseDto): string {
  if (pause.until !== null) return `, until ${formatMoment(pause.until)}`;
  if (pause.reason === AccountPauseReason.Outage)
    return '. 10db checks it every few minutes and resumes it by itself. Resume checks it now.';
  return pause.reason === AccountPauseReason.Refused ? ', until it is resumed' : '';
}

/**
 * The account's pause, if it has one: why, since when and until when, with a Resume for a refused,
 * monthly-cap or outage pause. A usage-limit pause shows when it ends and offers none.
 */
export function AccountPause({ account }: { readonly account: AccountDto }) {
  const pauses = useAccountPauses();
  const resume = useResumeAccount();
  const pause = pauses.data?.find((p) => p.accountId === account.id);
  if (!pause) return null;
  return (
    <Stack gap={4}>
      <Group gap="xs" align="flex-start">
        <Badge size="sm" variant="light" color="yellow" flex="none">
          Paused
        </Badge>
        <Text size="xs" c="dimmed" flex="1 1 160px">
          {REASON_LABEL[pause.reason]} since {formatMoment(pause.since)}
          {endText(pause)}
        </Text>
        {canResume(pause) ? (
          <Button
            size="compact-xs"
            variant="default"
            flex="none"
            aria-label={`Resume ${account.label}`}
            loading={resume.isPending}
            onClick={() => {
              resume.mutate(account.id);
            }}
          >
            Resume
          </Button>
        ) : null}
      </Group>
      {resume.isError ? (
        <Alert color="red" role="alert">
          {resume.error.message}
        </Alert>
      ) : null}
    </Stack>
  );
}
