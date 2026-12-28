import {
  EvalManifest,
  EvalManifestResult,
  EvalsDto,
  type EvalDriftDto,
  type EvalSuiteDto,
} from '@10db/contracts';
import { parseEvalAnswer } from './checked-call';
import { TendbError } from './errors';
import { usageOf } from './command-specs';
import type { CommandDeps } from './commands';
import { parseJson, readJson } from './read-json';
import { send, sentUnread } from './sent-action';

const REFUSED = /failed with 400: (.*)$/su;

function suiteLine(s: EvalSuiteDto): string {
  const latest =
    s.latest === null ? 'no result' : s.latest.passed ? 'latest passed' : 'latest FAILED';
  return `${s.key}  ${s.format ?? 'no results'}  ${String(s.runCount)} runs  ${latest}`;
}

function summary(evals: EvalsDto): string[] {
  return [
    `Commit ${evals.commit ?? 'none'}; ${evals.assessedAt === null ? 'not assessed yet' : `assessed ${evals.assessedAt}`}.`,
    ...(evals.suites.length === 0 ? ['No suites found.'] : evals.suites.map(suiteLine)),
    `Unlinked eval files: ${String(evals.unlinked.length)}${evals.unlinked.length === 0 ? '' : `\n${evals.unlinked.map((p) => `  ${p}`).join('\n')}`}`,
    evals.gaps === null
      ? 'Gaps: unknown until a manifest is recorded.'
      : `Gaps (LLM work with no eval): ${String(evals.gaps.length)}${evals.gaps.map((g) => `\n  ${g.label} (${g.where}, ${g.source})`).join('')}`,
    ...evals.callSites.map(
      (c) =>
        `Call pattern ${c.label}: ${c.count === null ? 'refused by git grep' : `${String(c.count)}${c.capped ? '+' : ''} sites`}`,
    ),
    ...(evals.drift === null ? [] : driftLines(evals.drift)),
  ];
}

function driftLines(drift: EvalDriftDto): string[] {
  return [
    `Since the assessment (${drift.since.slice(0, 12)}):`,
    ...drift.newEvalFiles.map((p) => `  new eval file no suite links: ${p}`),
    ...drift.newGaps.map((g) => `  new LLM work with no eval: ${g.label} (${g.where})`),
    ...drift.missingPaths.map((p) => `  no longer tracked: ${p}`),
  ];
}

/** Prints the evals 10db found in a project's repository, or records an assessment's manifest. */
export async function evalsCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [id, file] = args;
  if (!id) throw new TendbError(`usage: ${usageOf('evals')}`);
  const base = `/projects/${id}/evals`;
  if (file === undefined) {
    const evals = parseEvalAnswer(EvalsDto, await deps.api('GET', base), `GET ${base}`);
    for (const line of summary(evals)) deps.out(line);
    return;
  }
  const raw = readJson(deps, file);
  const manifest = EvalManifest.safeParse(raw);
  if (!manifest.success) {
    throw new TendbError(`${file} is not a manifest: ${manifest.error.message}`);
  }
  let result: EvalManifestResult | undefined;
  try {
    result = await send(deps, 'PUT', `${base}/manifest`, EvalManifestResult, manifest.data);
  } catch (e) {
    const body =
      e instanceof TendbError && e.status === 400 ? REFUSED.exec(e.message)?.[1] : undefined;
    const refusal = EvalManifestResult.safeParse(body === undefined ? undefined : parseJson(body));
    if (refusal.success && !refusal.data.ok) {
      throw new TendbError(`Refused, nothing recorded. ${refusal.data.message}`);
    }
    throw e;
  }
  if (result === undefined) return sentUnread(deps, `evals manifest for ${id}`, `run evals ${id}`);
  if (!result.ok) throw new TendbError(`Refused, nothing recorded. ${result.message}`);
  deps.out(
    `Recorded ${String(manifest.data.suites.length)} suites, ${String(manifest.data.gaps.length)} gaps and ${String(manifest.data.callPatterns.length)} call patterns.`,
  );
  for (const line of summary(result.evals)) deps.out(line);
}
