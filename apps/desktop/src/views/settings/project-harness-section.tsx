import {
  AccountId,
  CeilingMeasure,
  harnessChoices,
  USAGE_HANDOFF_MAX,
  USAGE_HANDOFF_MIN,
  type AccountDto,
  type HarnessChoice,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import { Alert, Box, Group, NumberInput, Select, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';
import { useAccounts, useAutoCeilingToday } from '../../daemon/account-queries';
import { DaemonRequestError } from '../../daemon/client';
import { queryKeys, usePatchProject } from '../../daemon/queries';
import { AccountSelect } from './account-select';
import { ClaudeSettingsCard } from './claude-settings-card';
import { CodexFeaturesCard } from './codex-features-card';
import { ClaudeEffectiveCard, CodexEffectiveCard } from './effective-settings-card';
import {
  backupMirrorsMain,
  harnessOptions,
  pairPatch,
  pairProblem,
  samePair,
  savedPair,
  withAccount,
  withBackupAccount,
  withBackupHarness,
  withHarness,
  type HarnessId,
  type PairDraft,
} from './harness-pair';
import { HiddenFieldAlert } from './hidden-field-alert';
import { asNumber, useProjectFields } from './project-fields-state';
import { useDraft } from './settings-drafts';
import { SettingRow, SettingsCard } from './setting-row';

const MIN_PCT = Math.round(USAGE_HANDOFF_MIN * 100);
const MAX_PCT = Math.round(USAGE_HANDOFF_MAX * 100);

/** The settings cards of each harness, in the order the section draws harnesses in use. */
type CardFields = ReturnType<typeof useProjectFields>;
const HARNESS_CARDS: Readonly<
  Record<
    HarnessId,
    (props: { readonly fields: CardFields; readonly note: string | undefined }) => ReactNode
  >
> = {
  claude: ({ fields, note }) => (
    <>
      <ClaudeSettingsCard
        text={fields.values.claudeHarnessSettings}
        error={fields.errors.claudeHarnessSettings}
        {...(note === undefined ? {} : { note })}
        onChange={(claudeHarnessSettings) => {
          fields.set({ claudeHarnessSettings });
        }}
      />
      <ClaudeEffectiveCard
        text={fields.values.claudeHarnessSettings}
        {...(note === undefined ? {} : { note })}
        onChange={(claudeHarnessSettings) => {
          fields.set({ claudeHarnessSettings });
        }}
      />
    </>
  ),
  codex: ({ fields, note }) => (
    <>
      <CodexFeaturesCard
        switches={fields.values.codexFeatures}
        {...(note === undefined ? {} : { note })}
        onChange={(codexFeatures) => {
          fields.set({ codexFeatures });
        }}
      />
      <CodexEffectiveCard
        switches={fields.values.codexFeatures}
        {...(note === undefined ? {} : { note })}
      />
    </>
  ),
};

/** The harnesses in use: the main pair's first, then the backup's when it differs. Others keep their stored settings, unshown. */
function harnessesInUse(
  pair: PairDraft | undefined,
): readonly { harness: HarnessId; note?: string }[] {
  if (pair === undefined) return [];
  if (pair.fallbackHarness === null || pair.fallbackHarness === pair.harness)
    return [{ harness: pair.harness }];
  return [{ harness: pair.harness }, { harness: pair.fallbackHarness, note: 'on backup' }];
}

/** Why `account` can't be picked for `harness`: the rule's reason, or null when it can. */
function refusalFor(
  choices: readonly HarnessChoice[],
  harness: HarnessId | null,
  account: Pick<AccountDto, 'id'>,
): string | null {
  if (harness === null) return null;
  const rule = choices
    .find((c) => c.harness === harness)
    ?.accounts.find((a) => a.accountId === account.id)?.rule;
  return rule === undefined || rule.allowed ? null : rule.why;
}

/** A harness picker: each option is one harness, disabled with its reason when no account can run it. */
function HarnessSelect({
  label,
  accounts,
  value,
  clearable = false,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly accounts: readonly AccountDto[];
  readonly value: HarnessId | null;
  readonly clearable?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (harness: HarnessId | null) => void;
}) {
  const options = harnessOptions(accounts);
  return (
    <Select
      aria-label={label}
      placeholder="None"
      allowDeselect={false}
      clearable={clearable}
      clearButtonProps={{ 'aria-label': `Clear ${label}` }}
      disabled={disabled}
      value={value}
      data={options.map((o) => ({ value: o.value, label: o.label, disabled: o.refusal !== null }))}
      renderOption={({ option }) => {
        const refusal = options.find((o) => o.value === option.value)?.refusal ?? null;
        return (
          <Stack gap={0}>
            <Text size="sm">{option.label}</Text>
            {refusal === null ? null : (
              <Text size="xs" c="dimmed">
                {refusal}
              </Text>
            )}
          </Stack>
        );
      }}
      onChange={(next) => {
        onChange(options.find((o) => o.value === next)?.value ?? null);
      }}
    />
  );
}

/** A pair save the daemon refused because the project moved since the draft began. */
class ProjectMovedError extends Error {
  override readonly name = 'ProjectMovedError';
  constructor(options: ErrorOptions) {
    super('This project moved while you were editing', options);
  }
}

/** What a save refused as stale tells the builder. */
const MOVED_NOTICE =
  'The account or backup changed while this page was open (10db moves a project at a usage limit). The page shows them as they are now; make your change again if you still want it.';

/**
 * The harness a project runs on each account, and which account bills it (Runs On), the backup pair 10db
 * moves it to near a usage limit, and the settings cards of each harness in use. Work in flight follows a
 * move at each lane's next session. Every field here waits for the page's Save.
 */
export function ProjectHarnessSection({ project }: { readonly project: ProjectDto }) {
  const accountsRead = useAccounts();
  const accounts = accountsRead.data ?? [];
  const patch = usePatchProject(project.id);
  const queryClient = useQueryClient();
  const [moved, setMoved] = useState(false);
  const limit = useProjectFields(project, [
    'budgetCeiling',
    'autoCeilingUsd',
    'autoCeilingShare',
    'autoCeilingSessions',
  ]);
  const settings = useProjectFields(project, ['claudeHarnessSettings', 'codexFeatures']);
  const choices = harnessChoices(accounts);
  const saved =
    accountsRead.data === undefined ? undefined : (savedPair(project, accounts) ?? undefined);
  // One patch for both pairs: the daemon checks the backup against the account sent with it.
  const pair = useDraft<PairDraft>({
    saved,
    same: samePair,
    problem: (value) => pairProblem(value, choices),
    save: async (value) => {
      if (saved === undefined) return;
      try {
        await patch.mutateAsync(pairPatch(value, saved));
      } catch (error) {
        // A pair patch has no other conflict: the project moved since the draft began. Show it as it is now.
        if (error instanceof DaemonRequestError && error.status === 409) {
          pair.reset();
          setMoved(true);
          await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
          throw new ProjectMovedError({ cause: error });
        }
        throw error;
      }
    },
  });
  const draft = pair.value;
  const edit = (next: (value: PairDraft) => PairDraft): void => {
    setMoved(false);
    if (draft !== undefined) pair.set(next(draft));
  };
  const handoff = useDraft<string | number>({
    saved: Math.round(project.usageHandoffAt * 100),
    save: (pct) => patch.mutateAsync({ usageHandoffAt: Number(pct) / 100 }),
    // The API's range, in whole percent: Save never sends what PATCH would refuse.
    problem: (value) => {
      const pct = Number(value);
      return value !== '' && Number.isInteger(pct) && pct >= MIN_PCT && pct <= MAX_PCT
        ? null
        : `Between ${String(MIN_PCT)}% and ${String(MAX_PCT)}%`;
    },
    same: (a, b) => Number(a) === Number(b) && a !== '',
  });
  const mirrored = draft !== undefined && backupMirrorsMain(draft);
  return (
    <Stack gap="md">
      {moved ? (
        <Alert
          color="yellow"
          title="This project moved"
          withCloseButton
          onClose={() => {
            setMoved(false);
          }}
        >
          {MOVED_NOTICE}
        </Alert>
      ) : null}
      <SettingsCard>
        <SettingRow
          label="Runs On"
          description="The harness that runs this project's sessions, and whose plan or key pays for them."
          help="Running tasks switch at their next session."
          searchTerms={['Account', 'Billing', 'Harness']}
          stacked
        >
          <Group gap="xs" align="center">
            <Box flex="1 1 200px">
              <HarnessSelect
                label="Harness"
                accounts={accounts}
                value={draft?.harness ?? null}
                onChange={(harness) => {
                  if (harness !== null) edit((v) => withHarness(v, accounts, harness));
                }}
              />
            </Box>
            <Text size="sm" c="dimmed">
              billed to
            </Text>
            <Box flex="1 1 200px">
              <AccountSelect
                aria-label="Account"
                placeholder="Pick an account"
                accounts={accounts}
                isDisabled={(a) => refusalFor(choices, draft?.harness ?? null, a)}
                value={draft?.accountId ?? null}
                allowDeselect={false}
                onChange={(value) => {
                  if (value !== null) edit((v) => withAccount(v, AccountId.parse(value)));
                }}
              />
            </Box>
          </Group>
        </SettingRow>
        <SettingRow
          label="Backup"
          description="Used when the account reaches its usage limit."
          help="A pay-as-you-go backup needs a monthly cap."
          searchTerms={['Backup Account', 'Fallback']}
          stacked
        >
          <Group gap="xs" align="center">
            <Box flex="1 1 200px">
              <HarnessSelect
                label="Backup Harness"
                accounts={accounts}
                value={draft?.fallbackHarness ?? null}
                clearable
                // After a usage-limit move the backup is the account the project runs on: one harness for it.
                disabled={mirrored}
                onChange={(harness) => {
                  edit((v) => withBackupHarness(v, accounts, harness));
                }}
              />
            </Box>
            <Text size="sm" c="dimmed">
              billed to
            </Text>
            <Box flex="1 1 200px">
              <AccountSelect
                aria-label="Backup Account"
                placeholder="None"
                // The project's own account is never offered, but after 10db moved the project onto its
                // fallback the recorded fallback is that account, and it still shows.
                accounts={accounts.filter(
                  (a) =>
                    a.id !== draft?.accountId ||
                    (a.id === project.fallbackAccountId && draft.accountId === project.accountId),
                )}
                isDisabled={(a) => refusalFor(choices, draft?.fallbackHarness ?? null, a)}
                value={draft?.fallbackAccountId ?? null}
                clearable
                clearButtonProps={{ 'aria-label': 'Clear Backup Account' }}
                onChange={(value) => {
                  edit((v) =>
                    withBackupAccount(
                      v,
                      project,
                      accounts,
                      value === null ? null : AccountId.parse(value),
                    ),
                  );
                }}
              />
            </Box>
          </Group>
        </SettingRow>
        <SettingRow
          label="Switch At"
          description="How much of a Claude plan's limit to use first."
          help="On a Claude plan, how much of the usage limit to use before running tasks hand off and move to the backup."
        >
          <NumberInput
            aria-label="Switch At"
            suffix="%"
            min={MIN_PCT}
            max={MAX_PCT}
            allowDecimal={false}
            clampBehavior="none"
            value={handoff.value ?? ''}
            error={handoff.problem}
            onChange={handoff.set}
          />
        </SettingRow>
        <SettingRow
          label="Spending Limit per Task"
          description="Models that cost more per task aren't used."
        >
          <NumberInput
            aria-label="Spending Limit per Task"
            min={0}
            decimalScale={2}
            prefix="$"
            placeholder="No limit"
            value={limit.values.budgetCeiling}
            error={limit.errors.budgetCeiling}
            onChange={(v) => {
              limit.set({ budgetCeiling: asNumber(v) });
            }}
          />
        </SettingRow>
      </SettingsCard>
      <SettingsCard
        title="Daily Ceiling for 10db's Own Work"
        description="Fix tasks and CI fixes 10db starts itself wait for the day once they reach it. Work you or your agent start is never held."
      >
        <SettingRow
          label="Dollars a Day"
          description="Counted on a pay-as-you-go account (Bedrock, an API key or OpenRouter)."
        >
          <NumberInput
            aria-label="Daily Ceiling, Dollars"
            min={0}
            decimalScale={2}
            prefix="$"
            clampBehavior="none"
            value={limit.values.autoCeilingUsd}
            error={limit.errors.autoCeilingUsd}
            onChange={(v) => {
              limit.set({ autoCeilingUsd: asNumber(v) });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Share of the Plan's Limit"
          description="Counted on a Claude or ChatGPT plan, from the share each session reports."
        >
          <NumberInput
            aria-label="Daily Ceiling, Share of the Plan's Limit"
            min={0}
            max={100}
            decimalScale={1}
            suffix="%"
            clampBehavior="none"
            value={limit.values.autoCeilingShare}
            error={limit.errors.autoCeilingShare}
            onChange={(v) => {
              limit.set({ autoCeilingShare: asNumber(v) });
            }}
          />
        </SettingRow>
        <SettingRow
          label="Sessions Not Measured"
          description="Counted for a plan session that reported no share and for a metered session that used tokens but has no cost (a model its list gives no price, or a Codex report of $0). Every kind of account checks this one."
        >
          <NumberInput
            aria-label="Daily Ceiling, Sessions Not Measured"
            min={1}
            allowDecimal={false}
            clampBehavior="none"
            value={limit.values.autoCeilingSessions}
            error={limit.errors.autoCeilingSessions}
            onChange={(v) => {
              limit.set({ autoCeilingSessions: asNumber(v) });
            }}
          />
        </SettingRow>
        <AutoCeilingToday projectId={project.id} />
      </SettingsCard>
      <HiddenFieldAlert fields={limit} />
      <Stack gap="xl">
        {harnessesInUse(draft).map(({ harness, note }) => (
          <Fragment key={harness}>{HARNESS_CARDS[harness]({ fields: settings, note })}</Fragment>
        ))}
      </Stack>
      <HiddenFieldAlert fields={settings} />
    </Stack>
  );
}

/** What each measure of the ceiling is counted in, for the line that says which one the account uses. */
const MEASURE_WORDS: Readonly<Record<CeilingMeasure, string>> = {
  [CeilingMeasure.Usd]: "Counted in dollars: this project's account is pay-as-you-go.",
  [CeilingMeasure.Share]: "Counted by the share of the plan's limit its sessions report.",
  [CeilingMeasure.Sessions]:
    'Counted by sessions that could not be measured: this plan has reported no share today.',
};

/** Today's count of 10db's own work, the measure in use and what it can't tell. */
function AutoCeilingToday({ projectId }: { readonly projectId: ProjectId }) {
  const today = useAutoCeilingToday(projectId).data;
  if (today === undefined) return null;
  const dollars = `$${today.usd.toFixed(2)}`;
  const share = `${String(Math.round(today.share * 1000) / 10)}% of the plan's limit`;
  const sessions = `${String(today.unmeasured)} ${today.unmeasured === 1 ? 'session' : 'sessions'} not measured`;
  return (
    <Stack gap={4} p="md" data-testid="auto-ceiling-today">
      <Text size="sm" fw={500}>
        Today: {dollars} · {share} · {sessions}
      </Text>
      <Text size="xs" c="dimmed">
        {MEASURE_WORDS[today.measure]}
        {today.carryOns > 0
          ? ` Carried on ${String(today.carryOns)} ${today.carryOns === 1 ? 'time' : 'times'} today.`
          : ''}
      </Text>
      <Text size="xs" c="dimmed">
        On a Claude plan the share is each session&apos;s portion of the plan&apos;s rise while it
        ran, split among the sessions running then by the tokens they used; on a Codex plan it is
        the whole rise. Your own use outside 10db at the same time still counts as 10db&apos;s: 10db
        stops early, never late.
      </Text>
    </Stack>
  );
}
