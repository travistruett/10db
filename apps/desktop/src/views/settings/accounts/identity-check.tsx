import {
  AccountGroupWord,
  AccountKind,
  AccountProblem,
  signsInWithLogin,
  type AccountDto,
  type AccountIdentityDto,
} from '@10db/contracts';
import { Alert, Anchor, Button, Collapse, Group, Paper, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { usePatchAccount, type useCheckAccountIdentity } from '../../../daemon/account-queries';
import { shownIdentity } from './shown-identity';

interface Offer {
  readonly label: 'Confirm' | 'Require';
  readonly value: string;
  /** What confirming means, for the login or organization shown above it. */
  readonly effect: string;
}

/** A workspace ID or organization has no spaces to wrap at. */
const WRAP_ANYWHERE = { overflowWrap: 'anywhere' } as const;

/**
 * What confirming the probe's result would record. It follows the daemon's refusal, never a local
 * comparison: only a refusal that waits on the builder's say-so (unconfirmed, or a different login)
 * offers its seen identity. Null: nothing to offer.
 */
function identityOffer(account: AccountDto, result: AccountIdentityDto): Offer | null {
  const { refusal } = result;
  if (signsInWithLogin(account.kind)) {
    if (refusal?.seenIdentity == null) return null;
    const { problem } = refusal;
    if (problem === AccountProblem.Unconfirmed || problem === AccountProblem.IdentityMismatch)
      return {
        label: 'Confirm',
        value: refusal.seenIdentity,
        effect:
          problem === AccountProblem.Unconfirmed || account.expectedIdentity === null
            ? 'Sessions on this account will run as this login.'
            : 'Sessions on this account will run as this login from now on.',
      };
    return null;
  }
  if (account.kind === AccountKind.AnthropicApiKey || account.kind === AccountKind.Bedrock) {
    const { organization } = result;
    if (refusal !== null || organization === null || account.expectedIdentity !== null) return null;
    return {
      label: 'Require',
      value: organization,
      effect: 'Sessions on this account must report this organization.',
    };
  }
  return null;
}

/** Waiting on the builder is yellow; a refusal that needs a fix is red. */
function refusalColor(problem: AccountProblem): 'yellow' | 'red' {
  switch (problem) {
    case AccountProblem.Unconfirmed:
    case AccountProblem.SignedOut:
    case AccountProblem.SecretMissing:
    case AccountProblem.KeychainUnavailable:
    case AccountProblem.StartTimeout:
    case AccountProblem.NoUsableModel:
      return 'yellow';
    case AccountProblem.IdentityMismatch:
    case AccountProblem.WrongCredentials:
    case AccountProblem.SecretChanged:
    case AccountProblem.CannotBill:
      return 'red';
  }
}

/** A login that belongs to no team has an organization named after its own email, which says nothing more. */
function groupWorthShowing({ email, organization }: AccountIdentityDto): string | null {
  return email !== null && organization?.startsWith(email) === true ? null : organization;
}

/** The models an account offers, folded: there can be over a dozen, and signing in needs none of them. */
function OfferedModels({ models }: { readonly models: readonly string[] }) {
  const [open, { toggle }] = useDisclosure(false);
  return (
    <Stack gap={4}>
      <Anchor
        component="button"
        type="button"
        size="xs"
        aria-expanded={open}
        onClick={toggle}
        style={{ alignSelf: 'flex-start' }}
      >
        {open ? 'Hide' : 'Show'} {models.length} {models.length === 1 ? 'Model' : 'Models'}
      </Anchor>
      <Collapse expanded={open}>
        <Stack gap={2}>
          {models.map((model) => (
            <Text key={model} size="xs" c="dimmed" style={WRAP_ANYWHERE}>
              {model}
            </Text>
          ))}
        </Stack>
      </Collapse>
    </Stack>
  );
}

/** Who an account runs as, what confirming it means and its models, with the button at the right. */
function LoginCard({
  title,
  name,
  group = null,
  effect = null,
  action = null,
  children,
}: {
  readonly title: string;
  readonly name: string;
  readonly group?: string | null;
  readonly effect?: string | null;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <Paper withBorder p="sm">
      <Stack gap="xs">
        <Group justify="space-between" align="center" wrap="nowrap">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text size="xs" c="dimmed">
              {title}
            </Text>
            <Text size="sm" fw={600} style={WRAP_ANYWHERE}>
              {name}
            </Text>
            {group === null ? null : (
              <Text size="xs" c="dimmed" style={WRAP_ANYWHERE}>
                {group}
              </Text>
            )}
          </Stack>
          {action}
        </Group>
        {effect === null ? null : (
          <Text size="xs" c="dimmed">
            {effect}
          </Text>
        )}
        {children}
      </Stack>
    </Paper>
  );
}

/**
 * Runs the identity probe on a click or when a browser sign-in has just finished, never otherwise: it starts Claude Code or Codex. Confirming records
 * exactly what the probe saw for this account.
 */
export function IdentityCheck({
  account,
  check,
  withButton = true,
}: {
  readonly account: AccountDto;
  /** The identity check, which the drawer also runs after a finished sign-in and from the steps' button. */
  readonly check: ReturnType<typeof useCheckAccountIdentity>;
  /** Whether it draws its own Check button; off where the sign-in steps carry one. */
  readonly withButton?: boolean;
}) {
  const patch = usePatchAccount(account.id);
  const isSubscription = signsInWithLogin(account.kind);
  // The result belongs to the account it was read for.
  const result = check.data?.accountId === account.id ? check.data : null;
  const offer = result === null ? null : identityOffer(account, result);
  const refusal = result?.refusal ?? null;
  const login = result?.email ?? null;
  const organization = result === null ? null : groupWorthShowing(result);
  const groupWord = account.agent?.groupWord ?? AccountGroupWord.Organization;
  // An unconfirmed login's refusal says only that, and Confirm says it with a way on.
  const problem =
    refusal?.problem === AccountProblem.Unconfirmed && offer !== null && login !== null
      ? null
      : refusal;
  // An account signed in with a key has an organization and no login, and Bedrock may name neither.
  const name = login ?? organization ?? offer?.value ?? null;
  const models =
    result === null || result.models.length === 0 ? null : <OfferedModels models={result.models} />;
  const confirmed = isSubscription && !check.isPending ? account.expectedIdentity : null;

  return (
    <Stack gap="xs">
      {withButton ? (
        <Button
          variant="default"
          style={{ alignSelf: 'flex-start' }}
          loading={check.isPending}
          onClick={() => {
            check.mutate(account.id);
          }}
        >
          {isSubscription ? 'Check Sign-In' : 'Check'}
        </Button>
      ) : null}
      {check.isPending ? (
        <Text size="sm" c="dimmed">
          Starting {account.agent?.label ?? 'the agent'} to read the account…
        </Text>
      ) : null}
      {check.isError ? (
        <Alert color="red" role="alert">
          {check.error.message}
        </Alert>
      ) : null}
      {result === null ? (
        confirmed === null ? null : (
          <LoginCard title="Runs as" name={shownIdentity(confirmed)} />
        )
      ) : (
        <Stack gap="xs">
          {problem === null ? null : (
            <Alert color={refusalColor(problem.problem)} role="alert">
              {problem.message}
            </Alert>
          )}
          {name === null ? (
            models
          ) : (
            <LoginCard
              title={login === null && organization !== null ? groupWord : 'Signed in as'}
              name={name}
              group={
                login === null || organization === null ? null : `${groupWord}: ${organization}`
              }
              effect={offer?.effect ?? null}
              action={
                offer === null ? null : (
                  <Button
                    style={{ flex: 'none' }}
                    loading={patch.isPending}
                    onClick={() => {
                      patch.mutate(
                        { expectedIdentity: offer.value },
                        {
                          onSuccess: () => {
                            check.reset();
                          },
                        },
                      );
                    }}
                  >
                    {offer.label}
                  </Button>
                )
              }
            >
              {models}
            </LoginCard>
          )}
          {patch.isError ? (
            <Alert color="red" role="alert">
              {patch.error.message}
            </Alert>
          ) : null}
        </Stack>
      )}
    </Stack>
  );
}
