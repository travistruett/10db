import {
  EVAL_LIVE_MAX_CAP_USD,
  EvalAssessmentState,
  EvalLiveRefusal,
  EvalLiveRunState,
  EvalLiveSpend,
  type AccountId,
  type EvalLiveBillingDto,
  type EvalLivePreviewDto,
  type EvalLiveRunDto,
  type ProjectId,
} from '@10db/contracts';
import { Button, Code, Group, Modal, NumberInput, Select, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { DaemonRequestError } from '../../daemon/client';
import {
  useEvals,
  useEvalLiveBilling,
  useEvalLivePreview,
  useEvalLiveRuns,
  useStartEvalLive,
  useStopEvalLive,
} from '../../daemon/evals-queries';
import { useSelectedProject } from '../../shell/selected-project';
import { SettingsSectionKey } from '../settings/sections';
import { AssessAction, useEvalAssessment } from './assess-action';
import { costText, dayTimeText } from './eval-figures';

const RefusalBody = z.object({ refusal: z.string() });

export const REFUSAL_WORDS: Readonly<Record<EvalLiveRefusal, string>> = {
  [EvalLiveRefusal.NoLive]:
    '10db does not know how this command runs yet. Assess the evals to find out.',
  [EvalLiveRefusal.NoSandbox]: "This 10db runs no sandbox, so it can't run a live eval.",
  [EvalLiveRefusal.DockerOff]: "This runs in Docker and the project's Docker switch is off.",
  [EvalLiveRefusal.ManifestChanged]: 'What the suite runs changed since this window opened.',
  [EvalLiveRefusal.Busy]: 'A live eval is already running in this project.',
  [EvalLiveRefusal.NoModels]: 'This suite takes no model from 10db.',
  [EvalLiveRefusal.BadModel]: 'A picked model is not one this suite accepts.',
  [EvalLiveRefusal.SpendUnreadable]:
    "10db couldn't read this account's spend, so it can't hold the cap. Try again, or bill another account.",
};

const STATE_WORDS: Readonly<Record<EvalLiveRunState, string>> = {
  [EvalLiveRunState.Running]: 'Running',
  [EvalLiveRunState.Passed]: 'Finished',
  [EvalLiveRunState.Failed]: 'Failed',
  [EvalLiveRunState.Stopped]: 'Stopped',
  [EvalLiveRunState.TimedOut]: 'Stopped at its time limit',
  [EvalLiveRunState.Interrupted]: 'Interrupted when 10db stopped',
  [EvalLiveRunState.Capped]: 'Stopped at its spend cap',
};

/** How the confirm window says a kind of account's spend is counted against the cap. */
const SPEND_WORDS: Readonly<Record<EvalLiveSpend, string>> = {
  [EvalLiveSpend.Live]:
    "10db reads spend from this account's key as the eval runs and stops it at the cap. If the eval uses another key, 10db sees none of it.",
  [EvalLiveSpend.Reported]:
    "The cap is counted from the eval's reported cost when it ends; nothing stops it during the run.",
  [EvalLiveSpend.Unmeasured]: "10db can't measure spend on this account; the eval still runs.",
};

/** The run in words: its state and, once it ended, the exit code. */
function runWords(run: EvalLiveRunDto): string {
  const code = run.exitCode === null ? '' : `, exit code ${String(run.exitCode)}`;
  return `${STATE_WORDS[run.state]}${run.state === EvalLiveRunState.Running ? '' : code}`;
}

/**
 * What the run has spent: so far against its cap while a live-spend run goes, what it cost once it ended, and
 * nothing for a run that bills no account or whose spend is only known at the end.
 */
function spendSuffix(run: EvalLiveRunDto): string {
  if (run.spend === null) return '';
  if (run.state === EvalLiveRunState.Running) {
    if (run.spend !== EvalLiveSpend.Live || run.spentUsd === null || run.capUsd === null) return '';
    return ` · Spent ${costText(run.spentUsd)} of ${costText(run.capUsd)}`;
  }
  return run.spentUsd === null ? ' · Cost unknown' : ` · Cost ${costText(run.spentUsd)}`;
}

function elapsedText(startedAt: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(startedAt).getTime()) / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

function Elapsed({ startedAt }: { readonly startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return <>{elapsedText(startedAt, now)}</>;
}

/** What the run may reach and how it ends; `cost` adds the last run's cost, which a Run's billing says instead. */
export function Notes({
  preview,
  cost,
}: {
  readonly preview: EvalLivePreviewDto;
  readonly cost: boolean;
}) {
  const lines: string[] = [];
  if (preview.docker) {
    lines.push(
      'Runs in your containers, with their keys and network. Needs your stack running.',
      preview.envFiles.length > 0 ? `Compose may read: ${preview.envFiles.join(', ')}` : '',
    );
  } else {
    lines.push(preview.hosts.length > 0 ? `May reach: ${preview.hosts.join(', ')}` : 'No hosts');
  }
  if (preview.loopback) lines.push('Can reach localhost: every port on this Mac');
  else if (preview.loopbackAsked)
    lines.push("Wants localhost, but the project's Allow localhost is off, so it stays closed");
  lines.push(
    preview.stopCommand !== null
      ? `Stop also runs: ${preview.stopCommand}`
      : preview.docker
        ? "Stop ends 10db's side; work in your containers may keep running"
        : 'Stop ends the command',
    `Stops after ${String(preview.timeoutMinutes)} ${preview.timeoutMinutes === 1 ? 'minute' : 'minutes'}`,
  );
  if (cost)
    lines.push(
      preview.lastRunCostUsd === null
        ? 'Last run cost unknown'
        : `Last run ${costText(preview.lastRunCostUsd)}`,
    );
  return (
    <Stack gap={4}>
      {lines
        .filter((l) => l !== '')
        .map((l) => (
          <Text key={l} size="sm" style={{ overflowWrap: 'anywhere' }}>
            {l}
          </Text>
        ))}
    </Stack>
  );
}

function RunView({
  projectId,
  run,
  onClose,
}: {
  readonly projectId: ProjectId;
  readonly run: EvalLiveRunDto;
  readonly onClose: () => void;
}) {
  const stop = useStopEvalLive(projectId);
  const running = run.state === EvalLiveRunState.Running;
  const stopping = run.stopping || stop.isPending || stop.isSuccess;
  return (
    <Stack gap="sm" data-testid="live-run">
      <Text size="xs" c="dimmed">
        {run.suiteKey}
      </Text>
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" fw={600}>
          {runWords(run)}
          {running ? (
            <>
              {' · '}
              <Elapsed startedAt={run.startedAt} />
            </>
          ) : null}
          {spendSuffix(run)}
        </Text>
        {running ? (
          stopping ? (
            <Text size="sm" c="dimmed">
              Stopping
            </Text>
          ) : (
            <Button
              size="xs"
              color="red"
              variant="light"
              onClick={() => {
                stop.mutate(run.id);
              }}
            >
              Stop
            </Button>
          )
        ) : (
          <Button size="xs" variant="default" onClick={onClose}>
            Close
          </Button>
        )}
      </Group>
      {stop.isError ? (
        <Text size="sm" c="red">
          {stop.error.message}
        </Text>
      ) : null}
      {run.state === EvalLiveRunState.Interrupted && !run.stopRan ? (
        <Text size="sm" c="yellow">
          The work in your containers may still be running.
        </Text>
      ) : null}
      {run.state === EvalLiveRunState.Passed ? (
        <Text size="xs" c="dimmed">
          Exit 0 means the command ran; the eval's verdict is the result it wrote, on the Evals
          page.
        </Text>
      ) : null}
      {run.tail === '' ? null : (
        <Code block mah={240} style={{ overflow: 'auto' }}>
          {run.tail}
        </Code>
      )}
    </Stack>
  );
}

/** True for the daemon's `manifest_changed` 409: the window refetches and says what changed instead. */
export function changedRefusal(error: unknown): boolean {
  if (!(error instanceof DaemonRequestError) || error.status !== 409) return false;
  const body = RefusalBody.safeParse(error.body);
  return body.success && body.data.refusal === EvalLiveRefusal.ManifestChanged;
}

/**
 * The confirm window's body, shared by Run and a model sweep: the command as stored, what it may reach, how Stop
 * ends it, its time limit, and a refusal in words with its way out. `before` is what a sweep adds above the notes;
 * `billing` is who a Run bills and its cap, shown even when the run is refused, and `ready` false holds the action.
 */
export function ConfirmBody({
  preview,
  seen,
  onAccept,
  verb,
  before = null,
  billing = null,
  ready = true,
  error,
  pending,
  onGo,
  onBack,
}: {
  readonly preview: EvalLivePreviewDto;
  /** The hash of the preview the builder was shown and the action will send. */
  readonly seen: string;
  /** The builder looked at the changed window: the action now sends the new hash. */
  readonly onAccept: () => void;
  readonly verb: string;
  readonly before?: ReactNode;
  readonly billing?: ReactNode;
  readonly ready?: boolean;
  readonly error: string | null;
  readonly pending: boolean;
  readonly onGo: () => void;
  readonly onBack?: () => void;
}) {
  const navigate = useNavigate();
  const changed = preview.previewHash !== seen;
  const refusal = preview.refusal;
  return (
    <Stack gap="md">
      <Code block>{preview.command}</Code>
      {before}
      {billing}
      {changed ? (
        <Text size="sm" c="yellow">
          {`This window now shows what changed. Check it, then press ${verb}.`}
        </Text>
      ) : null}
      {refusal !== null ? (
        <Stack gap={6}>
          <Text size="sm" c="red" data-testid="live-refusal">
            {refusal === EvalLiveRefusal.Busy && preview.running === null
              ? 'What an interrupted run left running is still being stopped. Try again in a moment.'
              : REFUSAL_WORDS[refusal]}
          </Text>
          {refusal === EvalLiveRefusal.DockerOff ? (
            <Button
              size="xs"
              variant="default"
              w="fit-content"
              onClick={() => {
                void navigate({
                  to: '/settings/$section',
                  params: { section: SettingsSectionKey.NetworkHosts },
                });
              }}
            >
              Open Settings › Allow Docker
            </Button>
          ) : null}
        </Stack>
      ) : (
        <>
          <Notes preview={preview} cost={billing === null} />
          {error === null ? null : (
            <Text size="sm" c="red">
              {error}
            </Text>
          )}
        </>
      )}
      <Group justify={onBack === undefined ? 'flex-end' : 'space-between'}>
        {onBack === undefined ? null : (
          <Button variant="subtle" onClick={onBack}>
            Back
          </Button>
        )}
        {refusal !== null ? null : changed ? (
          <Button variant="default" onClick={onAccept}>
            Show what runs now
          </Button>
        ) : (
          <Button loading={pending} disabled={!ready} onClick={onGo}>
            {verb}
          </Button>
        )}
      </Group>
    </Stack>
  );
}

/** A cap the daemon takes: a positive number of dollars up to the most a run may be capped at. */
function capOf(value: number | string): number | null {
  return typeof value === 'number' && value > 0 && value <= EVAL_LIVE_MAX_CAP_USD ? value : null;
}

const COST_LINE = 'Evals call paid models and cost money.';

/** The key's own OpenRouter limit, when the builder set one on openrouter.ai. */
function keyLimitText(billing: EvalLiveBillingDto): string | null {
  if (billing.keyLimitUsd === null) return null;
  const left =
    billing.keyLimitRemainingUsd === null ? '' : `, ${costText(billing.keyLimitRemainingUsd)} left`;
  return `This key's own OpenRouter limit: ${costText(billing.keyLimitUsd)}${left}`;
}

/**
 * Who a Run bills and what it may spend: the account picker, the estimate from the suite's last run, the cap where
 * the account's spend can be counted, and how it is counted.
 */
function Billing({
  billing,
  cap,
  onAccount,
  onCap,
}: {
  readonly billing: EvalLiveBillingDto;
  readonly cap: number | string;
  readonly onAccount: (id: AccountId) => void;
  readonly onCap: (cap: number | string) => void;
}) {
  const account = billing.accounts.find((a) => a.id === billing.accountId) ?? null;
  const limit = account?.spend === EvalLiveSpend.Live ? keyLimitText(billing) : null;
  return (
    <Stack gap={6} data-testid="live-billing">
      <Text size="sm" fw={600}>
        {COST_LINE}
      </Text>
      {billing.accounts.length === 0 ? (
        <Text size="sm">No account to bill, so 10db can't count what this run spends.</Text>
      ) : (
        <Select
          label="Bills"
          size="sm"
          allowDeselect={false}
          data={billing.accounts.map((a) => ({ value: a.id, label: a.label }))}
          value={billing.accountId}
          onChange={(value) => {
            const picked = billing.accounts.find((a) => a.id === value);
            if (picked !== undefined) onAccount(picked.id);
          }}
        />
      )}
      <Text size="sm">
        {billing.estimateUsd === null
          ? 'No estimate yet'
          : `Should cost about ${costText(billing.estimateUsd)}, from the last run`}
      </Text>
      {account === null || account.spend === EvalLiveSpend.Unmeasured ? null : (
        <NumberInput
          label="Spend cap"
          size="sm"
          prefix="$"
          decimalScale={2}
          min={0.01}
          max={EVAL_LIVE_MAX_CAP_USD}
          step={0.5}
          value={cap}
          onChange={onCap}
          error={
            capOf(cap) === null ? `A cap from $0.01 to $${String(EVAL_LIVE_MAX_CAP_USD)}` : null
          }
        />
      )}
      {limit === null ? null : <Text size="sm">{limit}</Text>}
      {account === null ? null : (
        <Text size="sm" c="dimmed">
          {SPEND_WORDS[account.spend]}
        </Text>
      )}
    </Stack>
  );
}

function Confirm({
  projectId,
  suiteKey,
  preview,
  billing,
  billingError,
  onAccount,
  onStarted,
}: {
  readonly projectId: ProjectId;
  readonly suiteKey: string;
  readonly preview: EvalLivePreviewDto;
  /** Who the run bills, read apart from the preview; undefined until it lands. */
  readonly billing: EvalLiveBillingDto | undefined;
  readonly billingError: string | null;
  readonly onAccount: (id: AccountId) => void;
  readonly onStarted: (run: EvalLiveRunDto) => void;
}) {
  const start = useStartEvalLive(projectId, suiteKey);
  // The hash of what the builder was shown last. A refetch that swaps the preview in place changes what Run
  // would post, so Run waits until the builder has seen the new one.
  const [seen, setSeen] = useState(preview.previewHash);
  // The cap the builder typed; null until they do, when the window's default stands.
  const [typedCap, setTypedCap] = useState<number | string | null>(null);
  const cap = typedCap ?? billing?.defaultCapUsd ?? '';
  const accountId = billing?.accountId ?? null;
  const capUsd = capOf(cap);
  const capped =
    billing?.accounts.find((a) => a.id === accountId)?.spend !== EvalLiveSpend.Unmeasured;
  return (
    <ConfirmBody
      preview={preview}
      seen={seen}
      onAccept={() => {
        setSeen(preview.previewHash);
      }}
      verb="Run"
      billing={
        billing !== undefined ? (
          <Billing billing={billing} cap={cap} onAccount={onAccount} onCap={setTypedCap} />
        ) : (
          <Stack gap={6} data-testid="live-billing">
            <Text size="sm" fw={600}>
              {COST_LINE}
            </Text>
            <Text size="sm" c={billingError === null ? 'dimmed' : 'red'}>
              {billingError ?? 'Reading which account this bills'}
            </Text>
          </Stack>
        )
      }
      // Run waits for the account and cap it will post: the builder sees what it bills first.
      ready={billing !== undefined && (accountId === null || !capped || capUsd !== null)}
      error={start.isError && !changedRefusal(start.error) ? start.error.message : null}
      pending={start.isPending}
      onGo={() => {
        start.mutate(
          {
            previewHash: seen,
            ...(accountId === null ? {} : { accountId }),
            ...(accountId === null || !capped || capUsd === null ? {} : { capUsd }),
          },
          { onSuccess: onStarted },
        );
      }}
    />
  );
}

function RunModal({
  projectId,
  suiteKey,
  opened,
  onClose,
}: {
  readonly projectId: ProjectId;
  readonly suiteKey: string;
  readonly opened: boolean;
  readonly onClose: () => void;
}) {
  // The account the builder picked in the window; null is the project's own.
  const [account, setAccount] = useState<AccountId | null>(null);
  const preview = useEvalLivePreview(projectId, suiteKey, opened);
  const runs = useEvalLiveRuns(projectId, suiteKey);
  const [runId, setRunId] = useState<string | null>(null);
  // A run going in the project, even one this window didn't start, is shown as running with its Stop.
  const run =
    runs.data?.find((r) => r.id === runId) ??
    (preview.data?.refusal === EvalLiveRefusal.Busy ? preview.data.running : null);
  // Read only while the open window shows its confirm: the daemon reads the account's key for it.
  const billing = useEvalLiveBilling(projectId, suiteKey, opened && run === null, account);
  return (
    <Modal
      opened={opened}
      onClose={() => {
        setRunId(null);
        setAccount(null);
        onClose();
      }}
      title="Run live eval"
      size="lg"
    >
      {run !== null ? (
        <RunView
          projectId={projectId}
          run={run}
          onClose={() => {
            setRunId(null);
            setAccount(null);
            onClose();
          }}
        />
      ) : preview.data ? (
        <Confirm
          projectId={projectId}
          suiteKey={suiteKey}
          preview={preview.data}
          billing={billing.data}
          billingError={billing.isError ? billing.error.message : null}
          onAccount={setAccount}
          onStarted={(started) => {
            setRunId(started.id);
          }}
        />
      ) : preview.isError ? (
        <Text size="sm" c="red">
          {preview.error.message}
        </Text>
      ) : (
        <PageLoading shape={PageLoadingShape.Lines} rows={4} label="Reading the run" />
      )}
    </Modal>
  );
}

function History({
  projectId,
  runs,
}: {
  readonly projectId: ProjectId;
  readonly runs: readonly EvalLiveRunDto[];
}) {
  const stop = useStopEvalLive(projectId);
  if (runs.length === 0) return null;
  return (
    <Stack gap={2} data-testid="live-runs">
      {stop.isError ? (
        <Text size="xs" c="red">
          {stop.error.message}
        </Text>
      ) : null}
      {runs.map((r) => (
        <Group key={r.id} gap="xs" wrap="nowrap" align="baseline">
          <Text size="xs" c="dimmed">
            {dayTimeText(r.startedAt)}
          </Text>
          <Text size="xs">
            {runWords(r)}
            {r.state === EvalLiveRunState.Running ? (
              <>
                {' · '}
                <Elapsed startedAt={r.startedAt} />
              </>
            ) : null}
            {r.state === EvalLiveRunState.Interrupted && !r.stopRan
              ? '; the work in your containers may still be running'
              : ''}
            {spendSuffix(r)}
          </Text>
          {r.state === EvalLiveRunState.Running &&
          (r.stopping || (!stop.isError && stop.variables === r.id)) ? (
            <Text size="xs" c="dimmed">
              Stopping
            </Text>
          ) : r.state === EvalLiveRunState.Running ? (
            <Button
              size="compact-xs"
              color="red"
              variant="light"
              onClick={() => {
                stop.mutate(r.id);
              }}
            >
              Stop
            </Button>
          ) : null}
        </Group>
      ))}
    </Stack>
  );
}

/**
 * A suite's Run beside its live command: the confirm window, and its last five runs with Stop on a running one.
 * A suite whose assessment recorded no `live` settings has no Run, and says how to get one.
 */
export function LiveRunControls({
  projectId,
  suiteKey,
  label = 'Run',
  beside = null,
}: {
  readonly projectId: ProjectId;
  readonly suiteKey: string;
  readonly label?: string;
  /** More actions on the same row as Run: the drawer's model sweeps. */
  readonly beside?: ReactNode;
}) {
  const preview = useEvalLivePreview(projectId, suiteKey, true);
  const runs = useEvalLiveRuns(projectId, suiteKey);
  const [opened, setOpened] = useState(false);
  const { project } = useSelectedProject();
  const evals = useEvals(projectId);
  const assessment = useEvalAssessment(
    evals.data?.assessment ?? { state: EvalAssessmentState.Idle, reason: null },
    projectId,
  );
  if (preview.data?.refusal === EvalLiveRefusal.NoLive) {
    return (
      <Stack gap={4} align="flex-start">
        <Text size="xs" c="dimmed">
          {REFUSAL_WORDS[EvalLiveRefusal.NoLive]}
        </Text>
        {project === null ? null : <AssessAction assessment={assessment} project={project} />}
      </Stack>
    );
  }
  // No Run until the daemon has said the suite may have one.
  if (preview.data === undefined) return null;
  return (
    <Stack gap="xs" align="flex-start">
      <Group gap="xs">
        <Button
          size="compact-sm"
          variant="default"
          onClick={() => {
            setOpened(true);
          }}
        >
          {label}
        </Button>
        {beside}
      </Group>
      <History projectId={projectId} runs={runs.data ?? []} />
      <RunModal
        projectId={projectId}
        suiteKey={suiteKey}
        opened={opened}
        onClose={() => {
          setOpened(false);
        }}
      />
    </Stack>
  );
}
