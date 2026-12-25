import {
  EvalEvidenceKind,
  evalGapPath,
  type EvalEvidence,
  type EvalsDto,
  type HazardDef,
  type StoredEvalManifest,
  type TaskDto,
} from '@10db/contracts';
import type { HistoryCommit } from '../git';
import { classifyPath } from '../guard';

/** One thing found in the project, by the id the model names it with. */
export interface Signal extends EvalEvidence {
  readonly id: string;
  /** What the model reads of it past `text`; empty when there is no more. */
  readonly detail: string;
  /** The tracked files it is about, most telling first. */
  readonly paths: readonly string[];
  /** Whether it touches code that calls a model or a prompt. */
  readonly aboutModel: boolean;
}

/** How many of each kind the model is shown. */
const MAX_GAPS = 25;
const MAX_FIXES = 40;
const MAX_BUGS = 15;
const MAX_TEXT = 300;
const MAX_DETAIL = 500;

/** A subject that says something was wrong and is now right. */
const FIX_SUBJECT =
  /^(?:fix|revert|hotfix|bug)\b|\b(?:bugfix|regression|hallucinat\w*|made[- ]up|wrong(?:ly)?)\b/iu;
/** A prompt by its file's name or its folder's. */
const PROMPT_PATH = /(?:^|[/._-])prompts?(?:[/._-]|$)/iu;

/** A trailer that names a person, which says nothing of the fix. */
const PERSON_TRAILER = /^[\w-]+-by:.*$/gimu;

const oneLine = (text: string, max = MAX_TEXT): string =>
  text
    .replaceAll(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, max);

/** Whether a path holds model work: a prompt, a file with a model call, or code some eval already covers. */
export function modelPaths(
  callFiles: ReadonlySet<string>,
  manifest: StoredEvalManifest | null,
): (path: string) => boolean {
  const covered: HazardDef = {
    name: 'covered',
    globs: manifest?.manifest.suites.flatMap((s) => s.coveredPaths) ?? [],
    commands: [],
  };
  return (path) =>
    callFiles.has(path) ||
    PROMPT_PATH.test(path) ||
    (covered.globs.length > 0 && classifyPath(path, [], [covered]).hazards.length > 0);
}

/**
 * What in the project points at an eval worth writing, strongest first within each kind: model calls no eval covers,
 * commits that fixed something (those that touched model work first), and open bugs. Each keeps the project's own
 * words, so a suggestion shows what was found and not what a model says was.
 */
export function proposalSignals({
  evals,
  commits,
  openTasks,
  tracked,
  isModelPath,
}: {
  readonly evals: Pick<EvalsDto, 'gaps'>;
  readonly commits: readonly HistoryCommit[];
  readonly openTasks: readonly Pick<TaskDto, 'id' | 'title' | 'kinds'>[];
  readonly tracked: ReadonlySet<string>;
  readonly isModelPath: (path: string) => boolean;
}): Signal[] {
  const gaps = (evals.gaps ?? []).slice(0, MAX_GAPS).map((gap, i): Signal => {
    const path = evalGapPath(gap.where);
    return {
      id: `C${String(i + 1)}`,
      kind: EvalEvidenceKind.Gap,
      text: oneLine(gap.label),
      ref: oneLine(gap.where),
      detail: oneLine(gap.why, MAX_DETAIL),
      paths: tracked.has(path) ? [path] : [],
      aboutModel: true,
    };
  });
  const fixes = commits
    .filter((c) => FIX_SUBJECT.test(c.subject))
    .map((c) => {
      // A file since moved or deleted can't be read or named, and a fix's own model files lead its list.
      const paths = c.paths.filter((p) => tracked.has(p));
      const about = paths.filter(isModelPath);
      return { ...c, about, paths: [...about, ...paths.filter((p) => !about.includes(p))] };
    });
  const ranked = [
    ...fixes.filter((f) => f.about.length > 0),
    ...fixes.filter((f) => f.about.length === 0),
  ]
    .slice(0, MAX_FIXES)
    .map((fix, i): Signal => ({
      id: `F${String(i + 1)}`,
      kind: EvalEvidenceKind.Fix,
      text: oneLine(fix.subject),
      ref: fix.commit,
      detail: oneLine(fix.body.replaceAll(PERSON_TRAILER, ''), MAX_DETAIL),
      paths: fix.paths.slice(0, 5),
      aboutModel: fix.about.length > 0,
    }));
  const bugs = openTasks
    .filter((t) => FIX_SUBJECT.test(t.title) || t.kinds.some((k) => /\bbug/u.test(k.key)))
    .slice(0, MAX_BUGS)
    .map((task, i): Signal => ({
      id: `B${String(i + 1)}`,
      kind: EvalEvidenceKind.Bug,
      text: oneLine(task.title),
      ref: task.id,
      detail: '',
      paths: [],
      aboutModel: false,
    }));
  return [...gaps, ...ranked, ...bugs];
}
