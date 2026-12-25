import {
  areaLabel,
  hasTags,
  isWithin,
  KnowledgeItemKind,
  KnowledgeScope,
  NotFoundError,
  PrincipleKind,
  StepRole,
  WorkStage,
  type AppliedRecord,
  type AppliesDto,
  type AppliesQuery,
  type AreaDef,
  type PartPath,
  type ProjectDto,
  type TaskStage,
} from '@10db/contracts';
import {
  getTask,
  latestWorkstreamOf,
  listDecisions,
  listKinds,
  listPrinciples,
  type DbReader,
} from '@10db/db';
import {
  Fit,
  fitOf,
  isPlaced,
  kindFits,
  placeFit,
  sortPrinciples,
  stageFits,
  type Tagged,
  type Work,
} from './matching';
import type { PackDecision, PackPrinciple } from './pack';
import { packForTask } from './task-pack';
import { foldersOf, workAt, workOfTask } from './work';

// What Applies Here: the records an agent gets for a place or a task, each with why. A task's answer is read off
// the pack its briefing is built from, so the two can't disagree.

/** The names a reason is worded with. */
interface Names {
  readonly project: string;
  readonly areas: readonly AreaDef[];
  readonly kinds: ReadonlyMap<string, string>;
}

const WHEN: Readonly<Record<WorkStage, string>> = {
  [WorkStage.Planning]: 'planning',
  [WorkStage.Building]: 'building',
  [WorkStage.Reviewing]: 'reviewing',
  [WorkStage.OutsideTasks]: 'working outside tasks',
};

const ROLE_OF_STAGE: Readonly<Record<TaskStage, StepRole>> = {
  [WorkStage.Planning]: StepRole.Plan,
  [WorkStage.Building]: StepRole.Implement,
  [WorkStage.Reviewing]: StepRole.Review,
};

const either = (words: readonly string[]): string => words.join(' or ');
const sentence = (words: readonly string[]): string => {
  const text = words.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Why a record is surely for the work: what it is meant for, and how the work was known to be that. */
function whySure(record: Tagged, work: Work, names: Names): string {
  const { parts, kinds, stages } = record.tags;
  const { part, place } = placeFit(parts, work);
  const known =
    work.text === '' ? '' : place === null ? ', which the task names' : ', which the task covers';
  const why = [
    ...(record.area === null ? [] : [`for the ${areaLabel(record.area, names.areas)} area`]),
    ...(part === null || record.area !== null ? [] : [`for ${part}${known}`]),
    ...(kinds.length === 0
      ? []
      : [
          `for ${either(kinds.filter((k) => work.kinds.includes(k)).map((k) => names.kinds.get(k) ?? k))} work`,
        ]),
    ...(stages.length === 0
      ? []
      : [`when ${either(stages.filter((s) => work.stages.includes(s)).map((s) => WHEN[s]))}`]),
  ];
  if (why.length > 0) return sentence(why);
  return record.scope === KnowledgeScope.You
    ? 'For all your projects'
    : `For everything in ${names.project}`;
}

/** What a record that only might be for the work depends on. */
function whyUnsure(record: Tagged, work: Work, names: Names): string {
  const { parts, kinds, stages } = record.tags;
  const at = placeFit(parts, work);
  return `Only ${[
    ...(at.fit === Fit.Unsure ? [`in ${at.part ?? either(parts)}`] : []),
    ...(kindFits(kinds, work) === Fit.Unsure
      ? [`for ${either(kinds.map((k) => names.kinds.get(k) ?? k))} work`]
      : []),
    ...(stageFits(stages, work) === Fit.Unsure
      ? [`when ${either(stages.map((s) => WHEN[s]))}`]
      : []),
  ].join(', ')}`;
}

const why = (record: Tagged, work: Work, names: Names): string =>
  fitOf(record, work) === Fit.Sure ? whySure(record, work, names) : whyUnsure(record, work, names);

function whyHidden(by: PackPrinciple, names: Names): string {
  const whose =
    by.scope === KnowledgeScope.Area && by.area !== null
      ? `The ${areaLabel(by.area, names.areas)} area’s`
      : `${names.project}’s`;
  return `${whose} own rule on this topic replaces it: “${by.statement}”`;
}

const principle = (p: PackPrinciple, because: string, placed = isPlaced(p)): AppliedRecord => ({
  kind: KnowledgeItemKind.Principle,
  id: p.id,
  principleKind: p.kind,
  words: p.statement,
  because,
  placed,
});
const decision = (d: PackDecision, because: string, placed = isPlaced(d)): AppliedRecord => ({
  kind: KnowledgeItemKind.Decision,
  id: d.id,
  words: d.question,
  because,
  placed,
});

/** The ones meant for this work or place first, and otherwise in the order given. */
const placedFirst = (records: readonly AppliedRecord[]): AppliedRecord[] =>
  records.toSorted((a, b) => Number(b.placed) - Number(a.placed));

const isRule = (p: PackPrinciple): boolean => p.kind !== PrincipleKind.Belief;

/**
 * Records for a place: no task's words pick among the decisions of the whole project, so those are counted. An area
 * of the whole repository names no folder, so its decisions are among them.
 */
function atPlace(db: DbReader, project: ProjectDto, path: PartPath, names: Names): AppliesDto {
  const work = workAt(project, path);
  const { id: projectId, areas } = project;
  const principles = listPrinciples(db, { projectId }).map((p) => foldersOf(p, areas));
  const decisions = listDecisions(db, { projectId }).map((d) => foldersOf(d, areas));
  const { kept, hidden } = sortPrinciples(principles.filter(isRule), work);
  const fitting = decisions.filter((d) => fitOf(d, work) !== Fit.No);
  const beliefs = principles.filter((p) => !isRule(p) && fitOf(p, work) !== Fit.No);
  const group = (fit: Fit) =>
    placedFirst([
      ...kept.flatMap((k) =>
        k.fit === fit
          ? [principle(k.principle, why(k.principle, work, names), hasTags(k.principle.tags))]
          : [],
      ),
      ...fitting.flatMap((d) =>
        hasTags(d.tags) && fitOf(d, work) === fit ? [decision(d, why(d, work, names))] : [],
      ),
    ]);
  const shown = kept.length + hidden.length + fitting.length + beliefs.length;
  return {
    applies: group(Fit.Sure),
    might: group(Fit.Unsure),
    hidden: hidden.map((h) => principle(h.principle, whyHidden(h.by, names))),
    leftOut: [],
    searchOnly: fitting.filter((d) => !hasTags(d.tags)).length + beliefs.length,
    elsewhere: principles.length + decisions.length - shown,
    found: true,
  };
}

/** Records for a task at a step: what its briefing holds, and what it had no room for. */
function atTask(db: DbReader, projectId: ProjectDto['id'], work: Work, names: Names): AppliesDto {
  const principles = listPrinciples(db, { projectId });
  const decisions = listDecisions(db, { projectId });
  const pack = packForTask(db, projectId, work);
  const { hidden } = sortPrinciples(principles.filter(isRule), work);
  const group = (fit: Fit) =>
    placedFirst([
      ...[...pack.policies, ...pack.heuristics]
        .filter((p) => fitOf(p, work) === fit)
        .map((p) => principle(p, why(p, work, names))),
      ...pack.decisions
        .filter((d) => fitOf(d, work) === fit)
        .map((d) => decision(d, why(d, work, names))),
    ]);
  const named = new Set<string>(
    [...pack.leftOut.policies, ...pack.leftOut.decisions].map((r) => r.id),
  );
  const noRoom = (r: { readonly id: string }): string =>
    named.has(r.id) ? 'Named in the briefing, not quoted' : 'Counted in the briefing, not named';
  const elsewhere = [...principles, ...decisions].filter((r) => fitOf(r, work) === Fit.No).length;
  const answered = {
    applies: group(Fit.Sure),
    might: group(Fit.Unsure),
    hidden: hidden.map((h) => principle(h.principle, whyHidden(h.by, names))),
    leftOut: [
      ...pack.noRoom.principles.map((p) => principle(p, noRoom(p))),
      ...pack.noRoom.decisions.map((d) => decision(d, noRoom(d))),
    ],
  };
  const shown = Object.values(answered).reduce((n, records) => n + records.length, 0);
  return {
    ...answered,
    searchOnly: principles.length + decisions.length - shown - elsewhere,
    elsewhere,
    found: true,
  };
}

/** What applies to a folder or file (`files` says whether the repository has it), or to a task at one of its steps. */
export function whatApplies(
  db: DbReader,
  project: ProjectDto,
  query: AppliesQuery,
  files: readonly string[] | null,
): AppliesDto {
  const names: Names = {
    project: project.name,
    areas: project.areas,
    kinds: new Map(listKinds(db).map((k) => [k.key, k.label])),
  };
  if ('path' in query) {
    const found = files === null || files.some((file) => isWithin(file, query.path));
    return { ...atPlace(db, project, query.path, names), found };
  }
  const task = getTask(db, query.task);
  if (task.projectId !== project.id) throw new NotFoundError('task', query.task);
  const run = latestWorkstreamOf(db, task.id)?.id ?? null;
  return atTask(db, project.id, workOfTask(db, task, run, ROLE_OF_STAGE[query.stage]), names);
}
