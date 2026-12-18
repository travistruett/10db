import {
  EVAL_LIVE_MAX_CAP_USD,
  EVAL_LIVE_REFUSAL_TEXT,
  EvalLiveBillingDto,
  EvalLivePreviewDto,
  EvalLiveRefusal,
  EvalLiveRunDto,
  EvalSuiteKey,
  RunEvalLiveBody,
} from '@10db/contracts';
import { z } from 'zod';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';
import { onlyProjectByRef, projectWithId } from './project-ref';
import { send, sentUnread } from './sent-action';

const RUN_USAGE = `usage: ${usageOf('eval-run')}`;
const RUNS_USAGE = `usage: ${usageOf('eval-runs')}`;
const NOTHING_STARTED = 'Refused, nothing started.';
const FAILED_WITH = /failed with (?:400|409): (.*)$/su;
const LiveRefusalBody = z.object({ refusal: z.enum(EvalLiveRefusal), message: z.string() });

function parse<T>(
  schema: { safeParse(v: unknown): { success: boolean; data?: T } },
  raw: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success || parsed.data === undefined) {
    throw new TendbError(`${what} answered something this skill doesn't understand.`);
  }
  return parsed.data;
}

const dollars = (usd: number): string => `$${usd.toFixed(2)}`;

function suiteKeyOf(raw: string, usage: string): EvalSuiteKey {
  const key = EvalSuiteKey.safeParse(raw);
  if (!key.success) throw new TendbError(`${raw} is not a suite key. ${usage}`);
  return key.data;
}

/** The project and suite, and the cap when `--cap` gives one, checked by the daemon's own rule for a cap. */
function runArgs(args: readonly string[]): { project: string; suite: string; cap?: number } {
  const positional: string[] = [];
  let cap: number | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--cap') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) throw new TendbError(RUN_USAGE);
      const checked = RunEvalLiveBody.shape.capUsd.safeParse(Number(value));
      if (!checked.success || checked.data === undefined) {
        throw new TendbError(
          `${NOTHING_STARTED} A cap is a dollar amount above $0 and at most 10db's maximum of $${String(EVAL_LIVE_MAX_CAP_USD)}.`,
        );
      }
      cap = checked.data;
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new TendbError(RUN_USAGE);
    } else {
      positional.push(arg);
    }
  }
  const [project, suite, ...extra] = positional;
  if (project === undefined || suite === undefined || extra.length > 0)
    throw new TendbError(RUN_USAGE);
  return { project, suite, ...(cap === undefined ? {} : { cap }) };
}

/** The daemon's refusal of a start, in its words, or undefined when the error is something else. */
function refusalOf(e: unknown): string | undefined {
  if (!(e instanceof TendbError) || (e.status !== 409 && e.status !== 400)) return undefined;
  const body = FAILED_WITH.exec(e.message)?.[1];
  if (body === undefined) return undefined;
  if (e.status === 400) return body;
  const refusal = LiveRefusalBody.safeParse(safeJson(body));
  return refusal.success ? refusal.data.message : undefined;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown; // checked by LiveRefusalBody next
  } catch {
    return undefined;
  }
}

/**
 * Starts a suite's live eval through 10db: it reads the preview, refuses what the preview refuses, and starts the run
 * at 10db's default cap or a lower `--cap`. The daemon picks the account billed (the project's when it can pay for
 * the suite's key, else the default account, else the first that can) and hands the run that account's key.
 */
export async function evalRunCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const parsedArgs = runArgs(args);
  // A paid run takes the ID only: a name can be shared, or be left behind by another project.
  const project = await projectWithId(deps, parsedArgs.project);
  const suite = suiteKeyOf(parsedArgs.suite, RUN_USAGE);
  const base = `/projects/${project.id}/evals/${encodeURIComponent(suite)}/live`;

  const preview = parse(EvalLivePreviewDto, await deps.api('GET', base), `GET ${base}`);
  if (preview.refusal !== null) {
    const busy =
      preview.refusal === EvalLiveRefusal.Busy && preview.running !== null
        ? ` Run ${preview.running.id} of ${preview.running.suiteKey} is running; read it with: node $T eval-runs ${project.id}`
        : '';
    throw new TendbError(`${NOTHING_STARTED} ${EVAL_LIVE_REFUSAL_TEXT[preview.refusal]}${busy}`);
  }

  const billing = parse(
    EvalLiveBillingDto,
    await deps.api('GET', `${base}/billing`),
    `GET ${base}/billing`,
  );
  if (parsedArgs.cap !== undefined && parsedArgs.cap > billing.defaultCapUsd) {
    throw new TendbError(
      `${NOTHING_STARTED} An agent may only lower the cap; 10db's default for ${suite} is ${dollars(billing.defaultCapUsd)}.`,
    );
  }

  // No account is named: the daemon picks who pays and refuses the skill's token one that names an account.
  const body: RunEvalLiveBody = {
    previewHash: preview.previewHash,
    ...(parsedArgs.cap === undefined ? {} : { capUsd: parsedArgs.cap }),
  };
  let run: EvalLiveRunDto | undefined;
  try {
    run = await send(deps, 'POST', `${base}/runs`, EvalLiveRunDto, body);
  } catch (e) {
    const refusal = refusalOf(e);
    if (refusal !== undefined) throw new TendbError(`${NOTHING_STARTED} ${refusal}`);
    throw e;
  }
  if (run === undefined)
    return sentUnread(deps, `eval-run of ${suite}`, `run eval-runs ${project.id} ${suite}`);
  deps.out(`Started live run ${run.id} of ${suite} on ${run.accountLabel ?? 'no account'}.`);
  deps.out(
    billing.estimateUsd === null
      ? 'Expected cost unknown.'
      : `Expected about ${dollars(billing.estimateUsd)}.`,
  );
  deps.out(
    run.capUsd !== null
      ? `10db stops it at ${dollars(run.capUsd)}.`
      : `10db cannot hold a dollar cap on this account's spend (${run.spend ?? 'no account'}); the suite's ${String(preview.timeoutMinutes)}-minute limit stops it.`,
  );
  deps.out(`Read it with: node $T eval-runs ${project.id} ${suite}`);
}

function runLine(run: EvalLiveRunDto): string {
  const spent = run.spentUsd === null ? 'unknown' : dollars(run.spentUsd);
  const cap = run.capUsd === null ? 'no cap' : `cap ${dollars(run.capUsd)}`;
  return [
    run.id,
    run.suiteKey,
    run.state,
    `exit ${run.exitCode === null ? '-' : String(run.exitCode)}`,
    `spent ${spent} of ${cap} (${run.spend ?? 'no account'})`,
    `started ${run.startedAt}`,
    ...(run.endedAt === null ? [] : [`ended ${run.endedAt}`]),
  ].join('  ');
}

/** Prints a project's live runs, newest first as the daemon gives them: state, exit, spend against the cap, and tail. */
export async function evalRunsCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, rawSuite, ...extra] = args;
  if (ref === undefined || extra.length > 0 || args.some((a) => a.startsWith('--')))
    throw new TendbError(RUNS_USAGE);
  const project = await onlyProjectByRef(deps, ref);
  const suite = rawSuite === undefined ? undefined : suiteKeyOf(rawSuite, RUNS_USAGE);
  const path = `/projects/${project.id}/evals/live/runs${suite === undefined ? '' : `?suite=${encodeURIComponent(suite)}`}`;
  const runs = parse(z.array(EvalLiveRunDto), await deps.api('GET', path), `GET ${path}`);
  if (runs.length === 0) {
    deps.out('No live runs.');
    return;
  }
  for (const run of runs) {
    deps.out(runLine(run));
    for (const line of run.tail.split('\n')) if (line !== '') deps.out(`  ${line}`);
  }
}
