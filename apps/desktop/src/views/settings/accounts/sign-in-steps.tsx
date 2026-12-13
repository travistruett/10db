import type { AccountDto } from '@10db/contracts';
import { Button } from '@mantine/core';
import { ConnectAccount } from './connect-account';

/**
 * How to sign a subscription in: Connect, with the check beside it. The check's result is
 * `IdentityCheck`'s.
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
  return (
    <ConnectAccount
      account={account}
      onConnected={onConnected}
      beside={
        <Button variant="default" onClick={onCheck}>
          Check Sign-In
        </Button>
      }
    />
  );
}
