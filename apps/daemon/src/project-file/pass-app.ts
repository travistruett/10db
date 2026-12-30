import {
  AppCommandSettings,
  AppUrl,
  CopyId,
  CopyProfile,
  InvalidError,
  PassId,
  ProjectFileActions,
  ProjectFileFrom,
  overlayProjectFile,
  type ProjectDto,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getPass,
  passCopyFacts,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

const PassAppIdentity = z.strictObject({
  version: z.literal(1),
  passId: PassId,
  copyId: CopyId,
  startSha: z.string().min(1),
  folderUrl: AppUrl.nullable(),
});

const PassAppTeardown = z.strictObject({
  sha: z.string().min(1),
  command: z.string().trim().min(1),
});

export const PassAppRecord = z.discriminatedUnion('state', [
  PassAppIdentity.extend({
    state: z.literal('waiting'),
    teardowns: z.array(PassAppTeardown),
  }),
  PassAppIdentity.extend({
    state: z.literal('resolved'),
    draft: z.boolean(),
    actions: ProjectFileActions,
    copy: CopyProfile.nullable(),
    settings: AppCommandSettings,
    previewCommand: z.string().nullable(),
    readySelector: z.string().nullable(),
    teardowns: z.array(PassAppTeardown),
  }),
]);
export type PassAppRecord = z.infer<typeof PassAppRecord>;

const passAppKey = (passId: PassId): string => `pass-app:${passId}`;

const StoredIdentity = z.object({
  passId: PassId,
  copyId: CopyId,
  startSha: z.string().min(1),
});

/**
 * Cleanup obligations that can be proved to belong to this copy, even when another part of its record is
 * damaged. The pass row's legacy pin is included so an explicit reconfiguration never drops it.
 */
export function preservedPassAppTeardowns(
  db: DbReader,
  passId: PassId,
): Extract<PassAppRecord, { state: 'resolved' }>['teardowns'] {
  const pass = getPass(db, passId);
  const facts = passCopyFacts(db, passId);
  const raw = getAppSetting(db, passAppKey(passId));
  const identity = StoredIdentity.safeParse(raw);
  const stored = z.object({ teardowns: z.array(z.unknown()) }).safeParse(raw);
  const teardowns =
    identity.success &&
    identity.data.passId === passId &&
    identity.data.copyId === facts.copyId &&
    identity.data.startSha === pass.startSha &&
    stored.success
      ? stored.data.teardowns.flatMap((value) => {
          const parsed = PassAppTeardown.safeParse(value);
          return parsed.success ? [parsed.data] : [];
        })
      : [];
  const legacy = PassAppTeardown.safeParse({
    sha: facts.teardownSha,
    command: facts.teardownCommand,
  });
  if (legacy.success) teardowns.push(legacy.data);
  return teardowns.filter(
    (value, index, all) =>
      all.findIndex((other) => other.sha === value.sha && other.command === value.command) ===
      index,
  );
}

function validateIdentity(db: DbReader, passId: PassId, record: PassAppRecord): void {
  const pass = getPass(db, passId);
  const copyId = passCopyFacts(db, passId).copyId;
  if (record.passId !== passId || record.copyId !== copyId || record.startSha !== pass.startSha)
    throw new InvalidError(
      `The saved app for "${pass.name}" does not match its copy. Try Again to configure this copy safely.`,
    );
}

/** The immutable app choice for this pass, or null for a pass made before choices were recorded. */
export function readPassApp(db: DbReader, passId: PassId): PassAppRecord | null {
  const raw = getAppSetting(db, passAppKey(passId));
  if (raw === undefined) return null;
  const parsed = PassAppRecord.safeParse(raw);
  if (!parsed.success)
    throw new InvalidError(
      `The saved app for this Workbench copy is damaged. Try Again to configure this copy safely.`,
    );
  validateIdentity(db, passId, parsed.data);
  return parsed.data;
}

/** Writes a validated app choice under this pass's one bounded-lifetime setting. */
export function writePassApp(ctx: WriteContext, passId: PassId, record: PassAppRecord): void {
  const parsed = PassAppRecord.parse(record);
  validateIdentity(ctx.tx, passId, parsed);
  setAppSetting(ctx, passAppKey(passId), z.json().parse(parsed));
}

/** Removes the app choice once the pass's copy is gone. */
export function deletePassApp(ctx: WriteContext, passId: PassId): void {
  deleteAppSetting(ctx, passAppKey(passId));
}

/** Lays the pass's immutable resolved app choice over today's project row. */
export function passAppProject(db: DbReader, passId: PassId, project: ProjectDto): ProjectDto {
  const record = readPassApp(db, passId);
  if (record === null) {
    if (passCopyFacts(db, passId).ranDraft === true)
      throw new InvalidError(
        `This Workbench copy ran a draft this version cannot recover safely. Try Again to configure it.`,
      );
    return project;
  }
  if (record.state === 'waiting') return project;
  const snapshot = {
    actions: record.actions,
    copy: record.copy,
    problem: null,
    from: ProjectFileFrom.Base,
    proposal: null,
    provedAt: null,
  };
  return {
    ...project,
    ...overlayProjectFile(record.settings, snapshot),
    appUrl: record.folderUrl,
    previewCommand: record.previewCommand,
    readySelector: record.readySelector,
    repoFile: { ...snapshot, settings: record.settings },
  };
}
