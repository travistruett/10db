import {
  ACTIVE_STATES,
  ClaimKind,
  ConflictError,
  DEFAULT_BOARD_COLUMN,
  Delivery,
  EventType,
  GENERATED_PATHS_NEED_COMMAND,
  GuestAdapter,
  harnessRule,
  hazardScope,
  InvalidError,
  isMetered,
  mintId,
  LOCAL_COPY_DEFAULT_NEEDS,
  NAME_LANDING_BRANCH,
  NotFoundError,
  overlayProjectFile,
  PRECHECK_NEEDS_GATE,
  ProjectFileSnapshot,
  LandingProtection,
  ProjectIcon,
  ProjectHarnesses,
  ProjectInput,
  ProjectLanding,
  ProjectPatch,
  workbenchProjectInputs,
  REGENERATE_NEEDS_PATHS,
  SCREENS_MATRIX_DEFAULT,
  TaskStatus,
  WorkspaceMode,
  TaskAutoChange,
  type AccountId,
  type AreaSplit,
  type HazardDef,
  type Provider,
  type ProjectDto,
  type ProjectId,
  type ProjectViewDto,
} from '@10db/contracts';
import { isDeepStrictEqual } from 'node:util';
import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import * as schema from '../schema';
import { defaultAccountId, getAccountRow, refuseAccountWithoutHarness } from './accounts';
import { currentBatch, findUnfinishedBatch, listUnfinishedBatches } from './batches';
import { insertBoardColumn } from './board-columns';
import { unfinishedCopyOf } from './local-copies';
import { moveAreaRecords } from './tagging';
import type { DbReader, WriteContext } from './store';

const DEFAULT_GUEST_ADAPTER = GuestAdapter.parse({});

/**
 * A stored adapter read leniently, so one odd row can't stop every project list from loading: a key the
 * contract no longer has is dropped, and a field missing or no longer allowed reads as its default.
 */
const StoredGuestAdapter = z.object({
  framing: GuestAdapter.shape.framing.catch(DEFAULT_GUEST_ADAPTER.framing),
  picker: GuestAdapter.shape.picker.catch(DEFAULT_GUEST_ADAPTER.picker),
  serviceWorker: GuestAdapter.shape.serviceWorker.catch(DEFAULT_GUEST_ADAPTER.serviceWorker),
  data: GuestAdapter.shape.data.catch(DEFAULT_GUEST_ADAPTER.data),
});

/** The account a new project binds to: the one it names, else the default; never an archived one. */
function accountFor(ctx: WriteContext, named: AccountId | undefined): AccountId {
  const id = named ?? defaultAccountId(ctx.tx);
  if (!id) throw new InvalidError('There is no account to bind the project to; create one first');
  const account = getAccountRow(ctx.tx, id);
  if (account.archived) throw new InvalidError(`Account "${account.label}" is archived`);
  refuseAccountWithoutHarness(ctx.tx, id);
  return id;
}

/**
 * A fallback is another account than the project's own, not archived, and capped when metered:
 * 10db moves work onto it without asking, and only the cap bounds that spend.
 */
function checkFallback(
  ctx: WriteContext,
  accountId: AccountId,
  fallbackId: AccountId | null,
): void {
  if (fallbackId === null) return;
  if (fallbackId === accountId)
    throw new InvalidError("A project's fallback is another account than its own");
  const fallback = getAccountRow(ctx.tx, fallbackId);
  if (fallback.archived) throw new InvalidError(`Account "${fallback.label}" is archived`);
  refuseAccountWithoutHarness(ctx.tx, fallbackId);
  if (isMetered(fallback.kind) && fallback.monthlyCapUsd === null)
    throw new InvalidError(
      `Set a monthly cap on "${fallback.label}" before making it a fallback: 10db moves work onto it without asking`,
    );
}

/**
 * The project's harness map with each named pair set. A pair the table refuses is refused with its rule's
 * reason, and one account named twice with different harnesses is ambiguous. An omitted harness leaves the
 * map alone, so the kind's first still applies. `current` is the stored map as it is, so an entry this
 * release can't read (a downgrade left it) stays through the save.
 */
function withHarnesses(
  ctx: WriteContext,
  current: Readonly<Record<string, unknown>>,
  pairs: readonly {
    readonly accountId: AccountId | null;
    readonly harness: Provider | undefined;
  }[],
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  const set = new Map<AccountId, Provider>();
  for (const { accountId, harness } of pairs) {
    if (accountId === null || harness === undefined) continue;
    const earlier = set.get(accountId);
    if (earlier !== undefined && earlier !== harness)
      throw new InvalidError('The main and backup name one account with two different harnesses');
    set.set(accountId, harness);
    const account = getAccountRow(ctx.tx, accountId);
    const rule = harnessRule(account.kind, harness);
    if (!rule.allowed) throw new InvalidError(rule.why);
    next[accountId] = harness;
  }
  return next;
}

export function insertProject(ctx: WriteContext, input: ProjectInput): ProjectDto {
  const config = ProjectInput.parse(input);
  const existing = ctx.tx
    .select({ name: schema.projects.name, archivedAt: schema.projects.archivedAt })
    .from(schema.projects)
    .where(eq(schema.projects.repoPath, config.repoPath))
    .get();
  if (existing?.archivedAt)
    throw new ConflictError(
      `Project "${existing.name}" is archived: restore it from Settings › Overview`,
    );
  if (existing)
    throw new ConflictError(`Project "${existing.name}" already uses ${config.repoPath}`);
  const { accountId: named, harness, fallbackHarness, ...rest } = config;
  const accountId = accountFor(ctx, named);
  checkFallback(ctx, accountId, rest.fallbackAccountId);
  const harnesses = ProjectHarnesses.parse(
    withHarnesses(ctx, {}, [
      { accountId, harness },
      { accountId: rest.fallbackAccountId, harness: fallbackHarness },
    ]),
  );
  const row: ProjectDto = {
    id: mintId('Project'),
    ...rest,
    landingProtection: LandingProtection.Unknown,
    icon: null,
    archivedAt: null,
    landingBranch: rest.landing === ProjectLanding.Branch ? rest.landingBranch : null,
    accountId,
    harnesses,
    movedFromAccountId: null,
    moveBackAt: null,
    sandboxDockerOptOut: false,
    claudeHarnessSettings: null,
    codexHarnessSettings: null,
    moveBackAutomatic: false,
    appUrl: null,
    readySelector: null,
    previewCommand: null,
    migrateCommand: null,
    screens: SCREENS_MATRIX_DEFAULT,
    leftOutPages: [],
    guestBrowserHosts: [],
    guestAdapter: { ...DEFAULT_GUEST_ADAPTER },
    authoringPrompts: [],
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  // No adapter is stored until the project declares one, so it keeps reading the defaults.
  ctx.tx
    .insert(schema.projects)
    .values({ ...row, guestAdapter: null })
    .run();
  ctx.emit({ type: EventType.ProjectCreated, entityType: 'project', entityId: row.id });
  insertBoardColumn(ctx, row.id, { name: DEFAULT_BOARD_COLUMN });
  return row;
}

/** A stored icon that no longer reads as one shows the initials rather than stopping the list. */
const StoredIcon = ProjectIcon.nullable().catch(null);

/**
 * A stored map read entry by entry: one a later or earlier release wrote and this one can't read is left out,
 * and the rest stay, so the next save doesn't erase them.
 */
const StoredHarnesses = z
  .record(z.string(), z.unknown())
  .catch({})
  .transform((raw): ProjectHarnesses => {
    const kept: ProjectHarnesses = {};
    for (const [account, harness] of Object.entries(raw)) {
      const entry = ProjectHarnesses.safeParse({ [account]: harness });
      if (entry.success) Object.assign(kept, entry.data);
    }
    return kept;
  });

/** The stored map's entries as they are, readable or not. */
const StoredHarnessEntries = z.record(z.string(), z.unknown()).catch({});

/**
 * The project with what its `10db.json` names applied over its Settings commands. One this release
 * can't read leaves Settings in charge until the file is read again.
 */
function withProjectFile(stored: ProjectDto, raw: unknown): ProjectDto {
  const file = ProjectFileSnapshot.safeParse(raw);
  if (!file.success) return stored;
  const settings = {
    appStartCommand: stored.appStartCommand,
    devLoginCommand: stored.devLoginCommand,
    copyTeardownCommand: stored.copyTeardownCommand,
    copiesRunApp: stored.copiesRunApp,
  };
  return {
    ...stored,
    ...overlayProjectFile(settings, file.data),
    repoFile: { ...file.data, settings },
  };
}

/** A project that declared no guest adapter reads with the defaults. */
export function toProjectDto(row: typeof schema.projects.$inferSelect): ProjectDto {
  const { projectFile, ...columns } = row;
  return withProjectFile(
    {
      ...columns,
      // Not stored: the daemon fills it in where it serves a project.
      landingProtection: LandingProtection.Unknown,
      icon: StoredIcon.parse(row.icon),
      guestAdapter: StoredGuestAdapter.parse(row.guestAdapter ?? {}),
      harnesses: StoredHarnesses.parse(row.harnesses),
      authoringPrompts: [],
    },
    projectFile,
  );
}

/** Records what the repository's `10db.json` says; null when it has none. Writes only a change. */
export function setProjectFile(
  ctx: WriteContext,
  id: ProjectId,
  snapshot: ProjectFileSnapshot | null,
): void {
  const row = ctx.tx
    .select({ projectFile: schema.projects.projectFile })
    .from(schema.projects)
    .where(eq(schema.projects.id, id))
    .get();
  if (!row) throw new NotFoundError('project', id);
  if (isDeepStrictEqual(row.projectFile, snapshot)) return;
  ctx.tx
    .update(schema.projects)
    .set({ projectFile: snapshot, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({
    type: EventType.ProjectChanged,
    entityType: 'project',
    entityId: id,
    data: { workbench: true },
  });
}

/** Points a project at where its repository is now. A path another project has is refused. */
export function setProjectRepoPath(ctx: WriteContext, id: ProjectId, repoPath: string): void {
  getProject(ctx.tx, id);
  const taken = ctx.tx
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(eq(schema.projects.repoPath, repoPath))
    .get();
  if (taken && taken.id !== id)
    throw new ConflictError(`Project "${taken.name}" already uses ${repoPath}`);
  ctx.tx
    .update(schema.projects)
    .set({ repoPath, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({
    type: EventType.ProjectChanged,
    entityType: 'project',
    entityId: id,
    data: { workbench: true },
  });
}

/** Sets or clears the project's icon; the caller has already kept its bytes under the sha. */
export function setProjectIcon(
  ctx: WriteContext,
  id: ProjectId,
  icon: ProjectIcon | null,
): ProjectDto {
  getProject(ctx.tx, id);
  ctx.tx
    .update(schema.projects)
    .set({ icon, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: id });
  return getProject(ctx.tx, id);
}

/** How many projects, archived ones included, show the icon with this sha: its file goes at none. */
export function countProjectsWithIcon(db: DbReader, sha256: string): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(schema.projects)
    .where(sql`json_extract(${schema.projects.icon}, '$.sha256') = ${sha256}`)
    .get();
  return row?.n ?? 0;
}

export function getProject(db: DbReader, id: ProjectDto['id']): ProjectDto {
  const row = db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
  if (!row) throw new NotFoundError('project', id);
  return toProjectDto(row);
}

/**
 * Every project, archived ones included. What guards a checkout (the sandbox's write-deny and trust
 * lists) reads this, so an archived project's folder stays protected.
 */
export function listProjects(db: DbReader): ProjectDto[] {
  return db
    .select()
    .from(schema.projects)
    .orderBy(asc(schema.projects.name))
    .all()
    .map(toProjectDto);
}

/** Projects the builder sees and 10db works on: archived ones are left out. */
export function listActiveProjects(db: DbReader): ProjectDto[] {
  return db
    .select()
    .from(schema.projects)
    .where(isNull(schema.projects.archivedAt))
    .orderBy(asc(schema.projects.name))
    .all()
    .map(toProjectDto);
}

/** The condition that leaves out rows of archived projects, for a cross-project query over `projectId`. */
export function ofActiveProject(projectId: SQLiteColumn): SQL {
  return sql`${projectId} not in (select ${schema.projects.id} from ${schema.projects} where ${schema.projects.archivedAt} is not null)`;
}

export function listArchivedProjects(db: DbReader): ProjectDto[] {
  return db
    .select()
    .from(schema.projects)
    .where(isNotNull(schema.projects.archivedAt))
    .orderBy(asc(schema.projects.name))
    .all()
    .map(toProjectDto);
}

/** Hides the project everywhere; every row stays, and `getProject` still resolves it. */
export function archiveProject(ctx: WriteContext, id: ProjectId): void {
  const project = getProject(ctx.tx, id);
  if (project.archivedAt) return;
  ctx.tx
    .update(schema.projects)
    .set({ archivedAt: ctx.now, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: id });
}

export function restoreProject(ctx: WriteContext, id: ProjectId): void {
  const project = getProject(ctx.tx, id);
  if (!project.archivedAt) return;
  ctx.tx
    .update(schema.projects)
    .set({ archivedAt: null, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: id });
}

/**
 * An area or hazard a running task holds must keep its name: a claim names it, and the task's
 * work depends on it. Its paths may change.
 */
function checkClaimedNames(
  ctx: WriteContext,
  id: ProjectId,
  current: ProjectDto,
  next: {
    readonly areas: readonly { name: string }[];
    readonly hazards: readonly Pick<HazardDef, 'name' | 'scope'>[];
  },
): void {
  // A claim row keeps the scope it was taken in, so a held hazard whose scope changed would be
  // looked for where it isn't, and granted to a second task.
  const scopeNow = new Map(current.hazards.map((h) => [h.name, hazardScope(h)]));
  const scopeNext = new Map(next.hazards.map((h) => [h.name, hazardScope(h)]));
  const kept = {
    [ClaimKind.Area]: new Set(next.areas.map((a) => a.name)),
    [ClaimKind.Hazard]: new Set(next.hazards.map((h) => h.name)),
  };
  const known = {
    [ClaimKind.Area]: new Set(current.areas.map((a) => a.name)),
    [ClaimKind.Hazard]: new Set(current.hazards.map((h) => h.name)),
  };
  const held = ctx.tx
    .select({
      kind: schema.claims.kind,
      name: schema.claims.name,
      title: schema.tasks.title,
    })
    .from(schema.claims)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.claims.workstreamId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(and(eq(schema.claims.projectId, id), isNull(schema.claims.releasedAt)))
    .all();
  for (const claim of held) {
    // The folder claim owns no path and names neither an area nor a hazard.
    if (claim.kind === ClaimKind.Folder) continue;
    if (known[claim.kind].has(claim.name) && !kept[claim.kind].has(claim.name))
      throw new ConflictError(
        `Can't remove or rename ${claim.kind} "${claim.name}": the running task "${claim.title}" holds it. Finish or stop that task first.`,
      );
    const [before, after] = [scopeNow.get(claim.name), scopeNext.get(claim.name)];
    if (claim.kind === ClaimKind.Hazard && before && after && before !== after)
      throw new ConflictError(
        `Can't change whether hazard "${claim.name}" is held per copy (its scope): the running task "${claim.title}" holds it. Finish or stop that task first.`,
      );
  }
}

/**
 * Refuses a split of an area the project lacks, or of one a run holds: a held claim keeps the files the
 * area had when it was granted, so the run could write a part another lane then claims.
 */
function checkSplits(ctx: WriteContext, current: ProjectDto, splits: readonly AreaSplit[]): void {
  for (const split of splits) {
    if (!current.areas.some((a) => a.name === split.from))
      throw new InvalidError(`There is no area "${split.from}" to split`);
    const holder = ctx.tx
      .select({ title: schema.tasks.title })
      .from(schema.claims)
      .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.claims.workstreamId))
      .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
      .where(
        and(
          eq(schema.claims.projectId, current.id),
          eq(schema.claims.kind, ClaimKind.Area),
          eq(schema.claims.name, split.from),
          isNull(schema.claims.releasedAt),
        ),
      )
      .get();
    if (holder)
      throw new ConflictError(
        `Can't split area "${split.from}": the running task "${holder.title}" holds it. Try again once it lets go, or leave the split out.`,
      );
  }
}

/** `names` with each split's `from` replaced in place by its `into`, each name once. */
const splitNames = (names: readonly string[], splits: readonly AreaSplit[]): string[] => [
  ...new Set(names.flatMap((name) => splits.find((s) => s.from === name)?.into ?? [name])),
];

/** Saved work's claims with each split area's claim replaced by one on each of its parts. */
function splitClaims(
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
  splits: readonly AreaSplit[],
): { kind: ClaimKind; name: string }[] {
  const next = claims.flatMap(({ kind, name }) =>
    (kind === ClaimKind.Area ? splitNames([name], splits) : [name]).map((part) => ({
      kind,
      name: part,
    })),
  );
  return next.filter((c, i) => next.findIndex((o) => o.kind === c.kind && o.name === c.name) === i);
}

/**
 * Every open task of the project that names a split area names all of its parts instead, in the same
 * write as the project's new areas, so no task is left on a narrowed name. The claims its saved work
 * will ask for are renamed the same way, whatever areas the task now names. The columns are written
 * directly: the parts hold every file the area held, so no rule that guards a task's own edit applies.
 */
function retagSplitTasks(ctx: WriteContext, id: ProjectId, splits: readonly AreaSplit[]): void {
  const from = new Set(splits.map((s) => s.from));
  const open = ctx.tx
    .select({
      id: schema.tasks.id,
      areas: schema.tasks.areas,
      keptClaims: schema.tasks.keptClaims,
    })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, id), eq(schema.tasks.status, TaskStatus.Open)))
    .all();
  for (const task of open) {
    if (task.keptClaims.some((c) => c.kind === ClaimKind.Area && from.has(c.name)))
      ctx.tx
        .update(schema.tasks)
        .set({ keptClaims: splitClaims(task.keptClaims, splits), updatedAt: ctx.now })
        .where(eq(schema.tasks.id, task.id))
        .run();
    if (!task.areas.some((name) => from.has(name))) continue;
    const areas = splitNames(task.areas, splits);
    ctx.tx
      .update(schema.tasks)
      .set({ areas, updatedAt: ctx.now })
      .where(eq(schema.tasks.id, task.id))
      .run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: task.id,
      data: { auto: TaskAutoChange.AreaSplit },
    });
  }
}

export function patchProject(ctx: WriteContext, id: ProjectId, patch: ProjectPatch): ProjectDto {
  const {
    areaSplits,
    harness,
    fallbackHarness,
    expectedAccountId,
    expectedFallbackAccountId,
    ...changes
  } = ProjectPatch.parse(patch);
  const current = getProject(ctx.tx, id);
  // A save drafted before the project moved would move it back, or erase its return account.
  const changesPair =
    changes.accountId !== undefined ||
    changes.fallbackAccountId !== undefined ||
    harness !== undefined ||
    fallbackHarness !== undefined;
  if (
    changesPair &&
    ((expectedAccountId !== undefined && expectedAccountId !== current.accountId) ||
      (expectedFallbackAccountId !== undefined &&
        expectedFallbackAccountId !== current.fallbackAccountId))
  )
    throw new ConflictError('This project moved since you opened it');
  if (areaSplits !== undefined) checkSplits(ctx, current, areaSplits);
  // A project that keeps a split area apart in its own copy keeps each of its parts apart too.
  if (
    areaSplits !== undefined &&
    (changes.isolate ?? current.isolate).some((n) => areaSplits.some((s) => s.from === n))
  )
    changes.isolate = ProjectPatch.parse({
      isolate: splitNames(changes.isolate ?? current.isolate, areaSplits),
    }).isolate;
  const nudgePct = changes.nudgePct ?? current.nudgePct;
  const handoffPct = changes.handoffPct ?? current.handoffPct;
  if (nudgePct <= handoffPct) throw new InvalidError('nudgePct must be above handoffPct');
  if (changes.delivery !== undefined && changes.delivery !== current.delivery) {
    // A copy's landing reads the project's delivery from the journal's pinned facts, so the change waits.
    const copy = unfinishedCopyOf(ctx.tx, id);
    if (copy !== null)
      throw new ConflictError(
        `${copy.title} is in a separate copy; let it ship or abandon it first`,
      );
    // A QUEUED pull-request workstream needs a batch to launch, so delivery can't change under work.
    const busy = ctx.tx
      .select({ id: schema.workstreams.id })
      .from(schema.workstreams)
      .where(
        and(
          eq(schema.workstreams.projectId, id),
          inArray(schema.workstreams.state, [...ACTIVE_STATES]),
        ),
      )
      .get();
    if (busy || findUnfinishedBatch(ctx.tx, id))
      throw new ConflictError(
        `${current.name} has unfinished work; finish or cancel it before changing its delivery`,
      );
  }
  // A copy lands only after the gate runs, so the command stays while a copy is unfinished.
  const copyLanding = changes.gateCommand === null ? unfinishedCopyOf(ctx.tx, id) : null;
  if (copyLanding !== null)
    throw new ConflictError(
      `${copyLanding.title} is in a separate copy, which lands through the gate command; let it ship or abandon it first`,
    );
  if (changes.areas !== undefined || changes.hazards !== undefined) {
    const areas = changes.areas ?? current.areas;
    const hazards = changes.hazards ?? current.hazards;
    const shared = areas.find((a) => hazards.some((h) => h.name === a.name));
    if (shared) throw new InvalidError(`"${shared.name}" is both an area and a hazard`);
    checkClaimedNames(ctx, id, current, { areas, hazards });
  }
  const delivery = changes.delivery ?? current.delivery;
  // Re-saving the fallback the project already has asks nothing again, even while it runs on it.
  if (
    changes.fallbackAccountId !== undefined &&
    changes.fallbackAccountId !== current.fallbackAccountId
  )
    checkFallback(ctx, changes.accountId ?? current.accountId, changes.fallbackAccountId);
  const landing = changes.landing ?? current.landing;
  const landingBranch =
    landing === ProjectLanding.Branch ? (changes.landingBranch ?? current.landingBranch) : null;
  if (landing === ProjectLanding.Branch && landingBranch === null)
    throw new InvalidError(NAME_LANDING_BRANCH);
  // A project with no gate command runs nothing, so a pre-check there would check nothing.
  const gateCommand = changes.gateCommand === undefined ? current.gateCommand : changes.gateCommand;
  const precheckCommand =
    changes.precheckCommand === undefined ? current.precheckCommand : changes.precheckCommand;
  if (precheckCommand !== null && gateCommand === null) throw new InvalidError(PRECHECK_NEEDS_GATE);
  const generatedPaths = changes.generatedPaths ?? current.generatedPaths;
  const regenerateCommand =
    changes.regenerateCommand === undefined ? current.regenerateCommand : changes.regenerateCommand;
  if (generatedPaths.length > 0 && regenerateCommand === null)
    throw new InvalidError(GENERATED_PATHS_NEED_COMMAND);
  if (generatedPaths.length === 0 && regenerateCommand !== null)
    throw new InvalidError(REGENERATE_NEEDS_PATHS);
  const localCopies = changes.localCopies ?? current.localCopies;
  // The default only changes where new tasks work, so it changes while work runs. A project that can no
  // longer make copies takes the default back to its folder in the same write; one the patch names
  // explicitly is refused instead.
  const canCopy = delivery === Delivery.PullRequest || (localCopies && gateCommand !== null);
  if (!canCopy && (changes.workspaceMode ?? current.workspaceMode) === WorkspaceMode.Worktree) {
    if (changes.workspaceMode === WorkspaceMode.Worktree)
      throw new InvalidError(LOCAL_COPY_DEFAULT_NEEDS);
    changes.workspaceMode = WorkspaceMode.Shared;
  }
  const stored = ctx.tx
    .select({ harnesses: schema.projects.harnesses })
    .from(schema.projects)
    .where(eq(schema.projects.id, id))
    .get();
  const harnesses = withHarnesses(ctx, StoredHarnessEntries.parse(stored?.harnesses), [
    { accountId: changes.accountId ?? null, harness },
    { accountId: changes.fallbackAccountId ?? null, harness: fallbackHarness },
  ]);
  const moving = changes.accountId !== undefined && changes.accountId !== current.accountId;
  if (changes.accountId !== undefined && moving) {
    // Work in flight moves too: each lane's next session runs on the new account.
    const account = getAccountRow(ctx.tx, changes.accountId);
    if (account.archived) throw new InvalidError(`Account "${account.label}" is archived`);
    refuseAccountWithoutHarness(ctx.tx, changes.accountId);
  }
  ctx.tx
    .update(schema.projects)
    // Any move forgets an earlier move back; a move for a usage limit records its own after this write.
    .set({
      ...changes,
      ...(harness === undefined && fallbackHarness === undefined ? {} : { harnesses }),
      ...(changes.landing !== undefined || changes.landingBranch !== undefined
        ? { landing, landingBranch }
        : {}),
      ...(moving ? { movedFromAccountId: null, moveBackAt: null, moveBackAutomatic: false } : {}),
      // The builder's own switch: turning Docker off is a choice 10db keeps, turning it on clears it.
      ...(changes.sandboxDocker === undefined
        ? {}
        : { sandboxDockerOptOut: !changes.sandboxDocker }),
      updatedAt: ctx.now,
    })
    .where(eq(schema.projects.id, id))
    .run();
  // The project's conversations bill to its account, so they move with it.
  if (changes.accountId !== undefined && moving)
    ctx.tx
      .update(schema.conversations)
      .set({ accountId: changes.accountId, updatedAt: ctx.now })
      .where(eq(schema.conversations.projectId, id))
      .run();
  if (areaSplits !== undefined) retagSplitTasks(ctx, id, areaSplits);
  const saved = getProject(ctx.tx, id);
  // An area's records reach no session once its name is gone, so they move in the save that drops it.
  moveAreaRecords(
    ctx,
    id,
    current.areas.filter((area) => !saved.areas.some((a) => a.name === area.name)),
  );
  ctx.emit({
    type: EventType.ProjectChanged,
    entityType: 'project',
    entityId: id,
    data: {
      workbench: !isDeepStrictEqual(workbenchProjectInputs(current), workbenchProjectInputs(saved)),
    },
  });
  return saved;
}

/**
 * 10db's own turning on of a project's Docker switch. Answers the project when it turned the switch
 * on, and null when it did nothing: the switch is already on, or the builder turned it off by hand.
 */
export function autoEnableDocker(ctx: WriteContext, id: ProjectId): ProjectDto | null {
  const current = getProject(ctx.tx, id);
  if (current.sandboxDocker || current.sandboxDockerOptOut) return null;
  ctx.tx
    .update(schema.projects)
    .set({ sandboxDocker: true, updatedAt: ctx.now })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({
    type: EventType.ProjectChanged,
    entityType: 'project',
    entityId: id,
    data: { workbench: true },
  });
  return getProject(ctx.tx, id);
}

/**
 * Records the account a project left for its usage limit and when that limit resets (null when nobody
 * said); a null record forgets it. `automatic` marks a move caused by the limit, which 10db reverses
 * by itself instead of asking.
 */
export function setMoveBack(
  ctx: WriteContext,
  id: ProjectId,
  moveBack: {
    readonly accountId: AccountId;
    readonly at: string | null;
    readonly automatic?: boolean;
  } | null,
): ProjectDto {
  getProject(ctx.tx, id);
  ctx.tx
    .update(schema.projects)
    .set({
      movedFromAccountId: moveBack?.accountId ?? null,
      moveBackAt: moveBack?.at ?? null,
      moveBackAutomatic: moveBack?.automatic ?? false,
      updatedAt: ctx.now,
    })
    .where(eq(schema.projects.id, id))
    .run();
  ctx.emit({ type: EventType.ProjectChanged, entityType: 'project', entityId: id });
  return getProject(ctx.tx, id);
}

/** The projects 10db is to offer the way back to an account they left. */
export function listMoveBacks(db: DbReader): ProjectDto[] {
  return listActiveProjects(db).filter((p) => p.movedFromAccountId !== null);
}

/** `GET /projects`: each project with the batch its view shows. */
export function listProjectViews(db: DbReader): ProjectViewDto[] {
  return listActiveProjects(db).map((p) => ({
    ...p,
    currentBatch: currentBatch(db, p.id),
    openBatches: listUnfinishedBatches(db, p.id),
  }));
}
