import {
  AreaName,
  AuthoredTaskPatch,
  DeferredProof,
  deferredProof,
  NewTaskInput,
<<<<<<< 221cf0f0fe9ca8a64be69b556d8c2689a022dbca
||||||| 700d2c3f2
  TaskPatch,
=======
  TaskId,
  TaskPatch,
>>>>>>> 086ae9ee0bb1a001b404b4883428bd78702b444d
  type TaskKind,
} from '@10db/contracts';
import type { z } from 'zod';
import type { KindView, ProjectView, TaskView } from './api-views';

const taskDraft = NewTaskInput.strict();
const taskPatch = AuthoredTaskPatch.strict();

const WHY_REQUIRED =
  'why: say in one sentence why this task matters to the builder (one line, at most 200 characters)';

/** A draft names kinds by key; the daemon takes each with who gave it, and this skill acts for the builder. */
export function withKindObjects(draft: unknown): unknown {
  if (typeof draft !== 'object' || draft === null || !('kinds' in draft)) return draft;
  const { kinds } = draft;
  if (!Array.isArray(kinds)) return draft;
  const objects: unknown[] = kinds.map((key: unknown) =>
    typeof key === 'string' ? ({ key, source: 'builder' } satisfies TaskKind) : key,
  );
  return { ...draft, kinds: objects };
}

function issues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join('.') || '(draft)'}: ${i.message}`);
}

function unknownKinds(draft: unknown, kinds: readonly KindView[]): string[] {
  if (typeof draft !== 'object' || draft === null || !('kinds' in draft)) return [];
  const known = kinds.map((k) => k.key);
  const given: unknown[] = Array.isArray(draft.kinds) ? draft.kinds : ['(not a list)'];
  return given
    .filter((k) => !known.includes(String(k)))
    .map((k) => `kinds: "${String(k)}" isn't one of ${known.join(', ')}`);
}

/** The strings of a draft's list field, as far as it is a list of strings; the schema reports the rest. */
export function stringsOf(draft: unknown, field: string): string[] {
  if (typeof draft !== 'object' || draft === null || !(field in draft)) return [];
  const value: unknown = Reflect.get(draft, field);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** One line each: the schema only needs a criterion to be non-empty, but a blank or multi-line one is no check. */
function criteriaProblems(criteria: unknown): string[] {
  if (!Array.isArray(criteria)) return [];
  const out: string[] = [];
  criteria.forEach((c: unknown, i) => {
    if (typeof c === 'string' && (c.trim() === '' || /[\r\n]/.test(c)))
      out.push(`acceptanceCriteria.${String(i)}: one line each, not blank`);
  });
  return out;
}

/**
 * Every reason a draft would not make a task in `project`: TaskInput's own rules, then what only the live
 * project knows (its areas, its tasks, the kinds). Every check runs on the draft as written, so one run
 * lists them all. Empty when it is fine.
 */
export function draftProblems(
  draft: unknown,
  project: ProjectView,
  tasks: readonly TaskView[],
  kinds: readonly KindView[],
): string[] {
  const out = unknownKinds(draft, kinds);
  const parsed = taskDraft.safeParse(withKindObjects(draft));
  if (!parsed.success) out.push(...issues(parsed.error).filter((p) => !p.startsWith('kinds')));
  const raw = typeof draft === 'object' && draft !== null ? draft : {};
  // The form leaves why optional for the builder; an agent filing for the builder always says why.
  const why: unknown = parsed.success ? parsed.data.why : (Reflect.get(raw, 'why') ?? '');
  if (typeof why === 'string' && why.trim() === '') out.push(WHY_REQUIRED);
  out.push(...criteriaProblems(Reflect.get(raw, 'acceptanceCriteria')));
  const areaNames = project.areas.map((a) => a.name);
  for (const a of stringsOf(draft, 'areas')) {
    if (!AreaName.safeParse(a).success || areaNames.includes(a)) continue;
    out.push(`areas: "${a}" isn't one of ${areaNames.join(', ')}`);
  }
  const taskIds = new Set(tasks.map((t) => t.id));
  for (const d of stringsOf(draft, 'dependsOn')) {
    if (TaskId.safeParse(d).success && !taskIds.has(d)) {
      out.push(`dependsOn: ${d} isn't a task in this project`);
    }
  }
  return out;
}

/**
 * One warning for each acceptance criterion of a draft that no lane can prove before the merge: it is about the
 * pull request's checks, about later runs or a later measurement, or about flakes, load or many runs. Such a
 * criterion is not refused; 10db settles the first from the pull request, turns the second into a dated reminder
 * and records the third as unproven, and none is a card.
 */
export function deferredCriterionWarnings(draft: unknown): string[] {
  if (typeof draft !== 'object' || draft === null || !('acceptanceCriteria' in draft)) return [];
  const criteria: unknown[] = Array.isArray(draft.acceptanceCriteria)
    ? draft.acceptanceCriteria
    : [];
  return criteria.flatMap((c) => {
    if (typeof c !== 'string') return [];
    const kind = deferredProof(c);
    if (kind === null) return [];
    switch (kind) {
      case DeferredProof.Later:
        return `"${c}" can only be shown by later runs or a later measurement, so no lane can prove it before the merge: 10db will note it as a reminder on the task, not ask you. Put what a lane can check now in the criteria, and the later check in the description.`;
      case DeferredProof.PullRequestChecks:
        return `"${c}" is about the pull request's checks, which 10db reads itself: it will not be asked as a card. Say what the lane can check now instead.`;
      case DeferredProof.Unprovable:
        return `"${c}" is about flakes, load or many runs, which no lane can prove and the builder could not judge better at a desk: 10db will record it as unproven in Activity, not ask you. Say what a lane can check now instead.`;
    }
  });
}

/**
 * What a project's recent answers say about kinds of question the builder keeps settling another way
 * than the lane guessed. Advice at authoring time; the task is made either way.
 */
export function authoringPromptWarnings(project: ProjectView): string[] {
  return project.authoringPrompts.map((p) => p.line);
}

/** Every reason a patch would not apply: AuthoredTaskPatch's own rules and the live kinds. Empty when it is fine. */
export function patchProblems(patch: unknown, kinds: readonly KindView[]): string[] {
  const out = unknownKinds(patch, kinds);
  const parsed = taskPatch.safeParse(withKindObjects(patch));
  if (!parsed.success) out.push(...issues(parsed.error).filter((p) => !p.startsWith('kinds')));
  if (typeof patch === 'object' && patch !== null) {
    out.push(...criteriaProblems(Reflect.get(patch, 'acceptanceCriteria')));
  }
  return out;
}
