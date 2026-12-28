import {
  Answerer,
  ForbiddenError,
  HazardScope,
  hazardScope,
  JudgeDecision,
  ProjectInput,
  ProjectLanding,
  signsInWithLogin,
  type AccountId,
  type AccountPatch,
  type HazardDef,
  type JudgeConfigPatch,
  type NewTaskInput,
  type ProjectConfig,
  type ProjectDto,
  type ProjectId,
  type ProjectPatch,
  type RadarSettingsDto,
  type SupportedAccountKind,
  type TaskDto,
  type TaskPatch,
  type UndoAction,
} from '@10db/contracts';
import { Because } from './action';
import { onlyYours } from './gate';

// What stays the builder's inside an action an agent may call. Each rule is pure: it answers the fields of a
// call that are the builder's to set, none when an agent may send it. The entry's `yours` says it in words.

/** Refuses an agent's call that sets what is the builder's, whole and naming each field. */
export function refuseYours(by: Answerer, fields: readonly string[]): void {
  if (by === Answerer.Builder || fields.length === 0) return;
  throw new ForbiddenError(`${onlyYours(Because.Limit).message} (${fields.join(', ')})`);
}

/** Refuses an agent's call that would approve something as the builder. */
export function refuseApproval(by: Answerer): void {
  if (by === Answerer.Agent) throw new ForbiddenError(onlyYours(Because.Approval).message);
}

/**
 * Refuses an agent's call that would merge work held for the builder: all of a project's, or by `held` a task's
 * own landing in a project whose other work lands by itself.
 */
export function refuseHeldMerge(
  by: Answerer,
  project: Pick<ProjectDto, 'landing'>,
  held = false,
): void {
  if (by === Answerer.Builder || (project.landing !== ProjectLanding.Hold && !held)) return;
  throw new ForbiddenError(onlyYours('the work is held for you to merge').message);
}

/** The project fields that widen what agents may run, reach or spend, or answer for the builder. */
const PROJECT_FIELDS = [
  'allowedCommands',
  'sandboxLoopback',
  'sandboxDocker',
  'appStartCommand',
  'migrateCommand',
  'claudeHarnessSettings',
  'codexHarnessSettings',
  'worktreeSeed',
  'guestAdapter',
  'guestBrowserHosts',
  'autoCeilingUsd',
  'autoCeilingShare',
  'autoCeilingSessions',
  'budgetCeiling',
  'answerFromRecords',
] as const satisfies readonly (keyof ProjectPatch & keyof ProjectDto)[];

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** An account's kind; undefined for one that isn't there, which the write refuses in its own words. */
export type KindOf = (id: AccountId) => SupportedAccountKind | undefined;

/** Whether work paid by a plan would be billed by use. */
export function leavesPlan(from: AccountId, to: AccountId, kindOf: KindOf): boolean {
  const [paid, billed] = [kindOf(from), kindOf(to)];
  return (
    paid !== undefined &&
    billed !== undefined &&
    signsInWithLogin(paid) &&
    !signsInWithLogin(billed)
  );
}

/** The account fields that move a project off a plan. Its backup takes over from the account it runs on. */
function accountsYours(
  asked: Pick<ProjectPatch, 'accountId' | 'fallbackAccountId'>,
  now: { readonly accountId: AccountId; readonly fallbackAccountId: AccountId | null },
  kindOf: KindOf,
): string[] {
  const { accountId, fallbackAccountId } = asked;
  return [
    ...(accountId !== undefined && leavesPlan(now.accountId, accountId, kindOf)
      ? ['accountId']
      : []),
    ...(fallbackAccountId != null &&
    leavesPlan(now.fallbackAccountId ?? now.accountId, fallbackAccountId, kindOf)
      ? ['fallbackAccountId']
      : []),
  ];
}

/** Whether `asked` drops one of the stored hazards, or narrows what it covers. */
const takesFromHazards = (asked: readonly HazardDef[], stored: readonly HazardDef[]): boolean =>
  stored.some((now) => {
    const next = asked.find((hazard) => hazard.name === now.name);
    return (
      next === undefined ||
      now.globs.some((glob) => !next.globs.includes(glob)) ||
      now.commands.some((command) => !next.commands.includes(command)) ||
      (hazardScope(now) === HazardScope.Project && hazardScope(next) !== HazardScope.Project)
    );
  });

export function projectPatchYours(
  patch: ProjectPatch,
  stored: ProjectDto,
  kindOf: KindOf,
): string[] {
  const held = stored.landing === ProjectLanding.Hold;
  return [
    ...PROJECT_FIELDS.filter((f) => patch[f] !== undefined && !same(patch[f], stored[f])),
    ...accountsYours(patch, stored, kindOf),
    ...(patch.hazards !== undefined && takesFromHazards(patch.hazards, stored.hazards)
      ? ['hazards']
      : []),
    // Work held for the builder to merge would land by itself.
    ...(held && patch.landing !== undefined && patch.landing !== stored.landing ? ['landing'] : []),
    ...(held && patch.delivery !== undefined && patch.delivery !== stored.delivery
      ? ['delivery']
      : []),
  ];
}

/** `defaultAccountId` is the account a project that names none runs on. */
export function newProjectYours(
  input: ProjectConfig,
  defaultAccountId: AccountId | null,
  kindOf: KindOf,
): string[] {
  const { name, repoPath, areas } = input;
  const plain: Readonly<Record<string, unknown>> = ProjectInput.parse({ name, repoPath, areas });
  const asked: Readonly<Record<string, unknown>> = input;
  return [
    ...PROJECT_FIELDS.filter((f) => !same(asked[f], plain[f])),
    ...(defaultAccountId === null
      ? []
      : accountsYours(input, { accountId: defaultAccountId, fallbackAccountId: null }, kindOf)),
  ];
}

const landsByItself = (landing: TaskDto['landing'] | undefined): boolean =>
  landing !== undefined && landing.kind !== 'hold';

/** A task may ask for no less than its project's hold. */
export const newTaskYours = (
  input: Pick<NewTaskInput, 'landing'>,
  project: Pick<ProjectDto, 'landing'>,
): string[] =>
  project.landing === ProjectLanding.Hold && landsByItself(input.landing) ? ['landing'] : [];

export const taskPatchYours = (
  patch: Pick<TaskPatch, 'landing'>,
  stored: Pick<TaskDto, 'landing'>,
): string[] => (!landsByItself(stored.landing) && landsByItself(patch.landing) ? ['landing'] : []);

const ACCOUNT_FIELDS = [
  'monthlyCapUsd',
  'payer',
  'expectedIdentity',
  'settings',
] as const satisfies readonly (keyof AccountPatch)[];

export const accountPatchYours = (patch: AccountPatch): string[] =>
  ACCOUNT_FIELDS.filter((field) => patch[field] !== undefined);

/** The decisions that say whether a call crosses a limit. */
const LIMITS_DECISIONS = [JudgeDecision.CrossesLimit, JudgeDecision.CrossesLimitSecond] as const;

/**
 * Another account answers the limits decisions with a model of its own, and a judge switched off answers none, so
 * both are the builder's too.
 */
export const judgePatchYours = (patch: JudgeConfigPatch): string[] => [
  ...(patch.enabled === undefined ? [] : ['enabled']),
  ...(patch.accountId === undefined ? [] : ['accountId']),
  ...LIMITS_DECISIONS.filter((decision) => patch.decisions?.[decision] !== undefined),
];

const RADAR_FIELDS = [
  'capTokens',
  'everywhereAccountId',
] as const satisfies readonly (keyof RadarSettingsDto)[];

export const radarSettingsYours = (asked: RadarSettingsDto, stored: RadarSettingsDto): string[] =>
  RADAR_FIELDS.filter((field) => asked[field] !== stored[field]);

/** What an undo is judged by. */
export interface UndoReads {
  readonly project: (id: ProjectId) => ProjectDto;
  /** The patch that putting settings back would save. */
  readonly patchBack: (
    action: Extract<UndoAction, { kind: 'restore_project_fields' }>,
    project: ProjectDto,
  ) => ProjectPatch;
  readonly kindOf: KindOf;
}

/**
 * The parts of an undo that are the builder's. Each kind is named, so one added later doesn't compile until it
 * says what an agent may put back.
 */
export function undoYours(action: UndoAction, { project, patchBack, kindOf }: UndoReads): string[] {
  switch (action.kind) {
    case 'move_project':
      return leavesPlan(project(action.projectId).accountId, action.accountId, kindOf)
        ? ['accountId']
        : [];
    // An agent may tighten a setting and never loosen it, by its own hand or by an undo.
    case 'restore_project_fields': {
      const now = project(action.projectId);
      return projectPatchYours(patchBack(action, now), now, kindOf);
    }
    case 'forget_claim_deadlock':
    case 'cancel_sign_in_repair':
    case 'restore_worktree':
    case 'restore_tasks':
      return [];
  }
}
