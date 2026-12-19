import { randomUUID } from 'node:crypto';
import {
  ConflictError,
  EventType,
  ExternalKind,
  LinearReadConnection,
  LinearReadIdentity,
  LinearReadsDto,
  UpstreamError,
  type LinearReadCheckDto,
  type LinearReadsInput,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  getAppSetting,
  getProject,
  getTask,
  getTasks,
  listProjects,
  listOwnLinearTaskIds,
  setAppSetting,
  type DbReader,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { linearReadKeyLabel, type Keychain, KeychainError } from '../environment';
import { createLinearReadClient, LinearReadError, type LinearReadClient } from './read-client';
import { reporterBlockedBy } from './reporter-events';
import { linearLinkOf } from './task-link';
import { keyUnusable } from './sign-in-needed';
import type { LinearSnapshot } from './snapshot';

const SETTING_KEY = 'linear.reads';
const ACCOUNT_PREFIX = 'linear-read:';
const LinearReadKeyAccount = z
  .string()
  .regex(/^linear-read:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);

const SavedConnection = LinearReadIdentity.extend({
  id: z.string().min(1),
  account: LinearReadKeyAccount,
});
type SavedConnection = z.infer<typeof SavedConnection>;

const LinearReadsSetting = z.strictObject({
  revision: z.number().int().nonnegative(),
  connections: z.array(SavedConnection),
  projects: z.record(z.string(), z.string()),
  pendingDeletion: z.array(LinearReadKeyAccount),
});
type LinearReadsSetting = z.infer<typeof LinearReadsSetting>;

const EMPTY_SETTING: LinearReadsSetting = {
  revision: 0,
  connections: [],
  projects: {},
  pendingDeletion: [],
};

interface CapturedConnection {
  readonly revision: number;
  readonly projectId: ProjectId;
  readonly connection: SavedConnection;
}

interface CapturedLink extends CapturedConnection {
  readonly taskId: TaskId;
  readonly key: string;
  readonly issueId: string;
}

/**
 * The project's saved Linear key can't be used, and no other sign-in stands in for it. The message names the
 * key and where to replace it.
 */
export class LinearKeyUnusableError extends Error {
  override readonly name = 'LinearKeyUnusableError';
  /** What is wrong with the key, finishing "This project's Linear key". */
  readonly why: string;
  constructor(why: string) {
    super(keyUnusable(why));
    this.why = why;
  }
}

/** A project's saved key, checked just now, for a session that presents it to Linear's own server. */
export interface LinearKeyUse {
  readonly apiKey: string;
  /** False once the key was replaced or disconnected, or the project's Linear or Your MCP servers went off. */
  current(): boolean;
}

/** What the reporter's session and sign-in check ask of a project's key. */
export type LinearProjectKeys = Pick<LinearReadServices, 'keyed' | 'useKey'>;

export interface LinearReadServices {
  /**
   * Whether the project has a saved key, usable or not. Reads the setting only, never the Keychain: while it is
   * true the key is the project's whole Linear connection, and the account's sign-in never stands in.
   */
  keyed(projectId: ProjectId): boolean;
  /**
   * The project's key for one session, after the Keychain and Linear agree it is still the saved key of the saved
   * workspace and viewer. Throws `LinearKeyUnusableError` when it is gone, belongs to another workspace or
   * viewer, or Linear refuses it; any other error is Linear or the Keychain being out of reach for now.
   */
  useKey(projectId: ProjectId): Promise<LinearKeyUse>;
  /** Retries safe credential cleanup and drops bindings whose projects no longer exist. */
  start(): void;
  getLinearReads(projectId: ProjectId): LinearReadsDto;
  setLinearReads(projectId: ProjectId, input: LinearReadsInput): Promise<LinearReadsDto>;
  checkLinearReads(projectId: ProjectId): Promise<LinearReadCheckDto>;
  /** Null means no native binding applies, so the caller may use the existing reporter. */
  snapshot(taskId: TaskId): Promise<LinearSnapshot | null>;
}

type SettingRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'valid'; readonly setting: LinearReadsSetting };

function readSetting(db: DbReader): SettingRead {
  const stored = getAppSetting(db, SETTING_KEY);
  if (stored === undefined) return { kind: 'absent' };
  const parsed = LinearReadsSetting.safeParse(stored);
  return parsed.success ? { kind: 'valid', setting: parsed.data } : { kind: 'invalid' };
}

function invalidMetadata(): ConflictError {
  return new ConflictError(
    '10db cannot read the saved Linear connection metadata. No credential was used or changed.',
  );
}

function settingForRead(db: DbReader): LinearReadsSetting {
  const read = readSetting(db);
  if (read.kind === 'invalid') throw invalidMetadata();
  return read.kind === 'valid' ? read.setting : EMPTY_SETTING;
}

function connectionOf(setting: LinearReadsSetting, projectId: ProjectId): SavedConnection | null {
  const id = setting.projects[projectId];
  if (id === undefined) return null;
  const found = setting.connections.find((connection) => connection.id === id);
  return found && !setting.pendingDeletion.includes(found.account) ? found : null;
}

function publicConnection(connection: SavedConnection): LinearReadConnection {
  return LinearReadConnection.parse({
    id: connection.id,
    workspaceId: connection.workspaceId,
    workspaceName: connection.workspaceName,
    viewerId: connection.viewerId,
    viewerName: connection.viewerName,
  });
}

function dtoOf(setting: LinearReadsSetting, projectId: ProjectId): LinearReadsDto {
  const current = connectionOf(setting, projectId);
  return LinearReadsDto.parse({
    revision: setting.revision,
    current: current === null ? null : publicConnection(current),
    unavailable: current === null && setting.projects[projectId] !== undefined,
    connections: setting.connections
      .filter((c) => !setting.pendingDeletion.includes(c.account))
      .map(publicConnection),
  });
}

function changed(): ConflictError {
  return new ConflictError('Linear read connections changed. Reload the setting and try again.');
}

function requireRevision(setting: LinearReadsSetting, revision: number): void {
  if (setting.revision !== revision) throw changed();
}

function sameIdentity(saved: SavedConnection, live: LinearReadIdentity): boolean {
  return saved.workspaceId === live.workspaceId && saved.viewerId === live.viewerId;
}

function identityChanged(): UpstreamError {
  return new UpstreamError(
    'This Linear key now belongs to a different workspace or viewer. Replace it in Settings.',
  );
}

function safeReadFailure(error: unknown): string {
  if (error instanceof LinearReadError || error instanceof KeychainError) return error.message;
  if (error instanceof UpstreamError || error instanceof ConflictError) return error.message;
  return 'Linear could not be read. Check the saved key and try again.';
}

async function upstreamRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof LinearReadError || error instanceof KeychainError)
      throw new UpstreamError(error.message);
    throw error;
  }
}

function upstreamOf(error: unknown): Error {
  if (error instanceof LinearReadError) return new UpstreamError(error.message);
  return error instanceof Error ? error : new UpstreamError('Linear could not be read.');
}

function references(setting: LinearReadsSetting): Set<string> {
  const ids = new Set(Object.values(setting.projects));
  return new Set(
    setting.connections
      .filter((connection) => ids.has(connection.id))
      .map((connection) => connection.account),
  );
}

function retireUnused(
  setting: LinearReadsSetting,
  projects: Record<string, string>,
  pendingDeletion: readonly string[],
): Pick<LinearReadsSetting, 'connections' | 'pendingDeletion'> {
  const used = new Set(Object.values(projects));
  const retired = setting.connections.filter((connection) => !used.has(connection.id));
  return {
    connections: setting.connections.filter((connection) => used.has(connection.id)),
    pendingDeletion: [
      ...new Set([...pendingDeletion, ...retired.map((connection) => connection.account)]),
    ],
  };
}

function captureConnection(state: StateStore, projectId: ProjectId): CapturedConnection | null {
  getProject(state.db, projectId);
  const setting = settingForRead(state.db);
  const connection = connectionOf(setting, projectId);
  if (connection === null) {
    if (setting.projects[projectId] !== undefined)
      throw new ConflictError(
        'The saved Linear connection is unavailable. Replace it or disconnect in Settings.',
      );
    return null;
  }
  return { revision: setting.revision, projectId, connection };
}

/**
 * Whether the project's saved connection is the one captured. Each connect makes a new id and account, so the
 * setting's revision, which every project's change moves, says nothing about this one.
 */
function stillCurrent(state: StateStore, captured: CapturedConnection): boolean {
  const current = settingForRead(state.db);
  const connection = connectionOf(current, captured.projectId);
  return (
    connection?.id === captured.connection.id &&
    connection.account === captured.connection.account &&
    !current.pendingDeletion.includes(connection.account)
  );
}

function requireCurrent(state: StateStore, captured: CapturedConnection): void {
  if (!stillCurrent(state, captured)) throw changed();
}

function linkStillCurrent(state: StateStore, captured: CapturedLink): boolean {
  if (!stillCurrent(state, captured)) return false;
  const link = linearLinkOf(state.db, captured.taskId)?.link;
  return link?.id === captured.key && link.issueId === captured.issueId;
}

function projectLinks(
  state: StateStore,
  projectId: ProjectId,
): { readonly taskId: TaskId; readonly key: string; readonly issueId: string }[] {
  return getTasks(state.db, listOwnLinearTaskIds(state.db, projectId)).flatMap((task) =>
    task.external?.kind === ExternalKind.Linear
      ? [{ taskId: task.id, key: task.external.id, issueId: task.external.issueId }]
      : [],
  );
}

/** Project-scoped Linear read settings and immutable Keychain credential lifecycle. */
export function createLinearReadService(deps: {
  readonly state: StateStore;
  readonly keychain: Keychain;
  readonly send: typeof fetch;
  /** A project's key was connected, replaced, selected or disconnected: held updates are tried again at once. */
  readonly changed?: (projectId: ProjectId) => void;
}): LinearReadServices {
  const { state, keychain } = deps;
  const clientFor = (apiKey: string): LinearReadClient => createLinearReadClient(deps.send, apiKey);

  const cleanup = (): void => {
    const pending = state.write((ctx) => {
      const read = readSetting(ctx.tx);
      if (read.kind !== 'valid') return [];
      const setting = read.setting;
      const projectsThatExist = new Set<string>(listProjects(ctx.tx).map((project) => project.id));
      const projects = Object.fromEntries(
        Object.entries(setting.projects).filter(([projectId]) => projectsThatExist.has(projectId)),
      );
      const retired = retireUnused(setting, projects, setting.pendingDeletion);
      const next = { ...setting, ...retired, projects };
      setAppSetting(ctx, SETTING_KEY, next);
      return next.pendingDeletion.filter((account) => !references(next).has(account));
    });

    const removed: string[] = [];
    for (const account of pending) {
      try {
        keychain.remove(account);
        removed.push(account);
      } catch {
        // The pending journal keeps the item eligible for the next start or edit.
      }
    }
    if (removed.length === 0) return;
    state.write((ctx) => {
      const read = readSetting(ctx.tx);
      if (read.kind !== 'valid') return;
      const setting = read.setting;
      const used = references(setting);
      setAppSetting(ctx, SETTING_KEY, {
        ...setting,
        pendingDeletion: setting.pendingDeletion.filter(
          (account) => !removed.includes(account) || used.has(account),
        ),
      });
    });
  };

  const verifiedClient = async (
    captured: CapturedConnection,
  ): Promise<{ readonly client: LinearReadClient; readonly identity: LinearReadIdentity }> => {
    const apiKey = await upstreamRead(() => keychain.readAsync(captured.connection.account));
    requireCurrent(state, captured);
    if (apiKey === null)
      throw new UpstreamError('The saved Linear key is unavailable. Replace it in Settings.');
    const client = clientFor(apiKey);
    const identity = await upstreamRead(() => client.identity());
    requireCurrent(state, captured);
    if (!sameIdentity(captured.connection, identity)) throw identityChanged();
    return { client, identity };
  };

  return {
    start: cleanup,
    keyed(projectId) {
      const read = readSetting(state.db);
      return read.kind === 'valid' && read.setting.projects[projectId] !== undefined;
    },
    async useKey(projectId) {
      let captured: CapturedConnection | null;
      try {
        captured = captureConnection(state, projectId);
      } catch (error) {
        throw new LinearKeyUnusableError(
          error instanceof ConflictError ? 'is no longer saved' : 'cannot be read',
        );
      }
      if (captured === null) throw new LinearKeyUnusableError('is not saved');
      const { connection } = captured;
      const blocked = reporterBlockedBy(state.db, projectId);
      if (blocked !== null) throw new ConflictError(blocked);
      let apiKey: string | null;
      try {
        apiKey = await keychain.readAsync(connection.account);
      } catch (error) {
        if (error instanceof KeychainError && !error.timedOut)
          throw new LinearKeyUnusableError('cannot be read from the Keychain');
        throw new UpstreamError('The Keychain did not answer. 10db will try again.');
      }
      requireCurrent(state, captured);
      if (apiKey === null) throw new LinearKeyUnusableError('is gone from the Keychain');
      let identity: LinearReadIdentity;
      try {
        identity = await clientFor(apiKey).identity();
      } catch (error) {
        if (error instanceof LinearReadError && error.code === 'unauthorized')
          throw new LinearKeyUnusableError('was refused by Linear');
        throw upstreamOf(error);
      }
      requireCurrent(state, captured);
      if (!sameIdentity(connection, identity))
        throw new LinearKeyUnusableError('now belongs to a different workspace or viewer');
      const key = apiKey;
      return {
        apiKey: key,
        current: () =>
          stillCurrent(state, captured) && reporterBlockedBy(state.db, projectId) === null,
      };
    },
    getLinearReads(projectId) {
      getProject(state.db, projectId);
      return dtoOf(settingForRead(state.db), projectId);
    },
    async setLinearReads(projectId, input) {
      getProject(state.db, projectId);
      cleanup();
      if (input.action === 'connect') {
        const client = clientFor(input.apiKey);
        const identity = await upstreamRead(() => client.identity());
        const id = randomUUID();
        const account = `${ACCOUNT_PREFIX}${randomUUID()}`;
        state.write((ctx) => {
          getProject(ctx.tx, projectId);
          const setting = settingForRead(ctx.tx);
          requireRevision(setting, input.revision);
          setAppSetting(ctx, SETTING_KEY, {
            ...setting,
            pendingDeletion: [...new Set([...setting.pendingDeletion, account])],
          });
        });
        keychain.write(
          account,
          input.apiKey,
          linearReadKeyLabel(identity.workspaceName, identity.viewerName),
        );
        const next = state.write((ctx) => {
          getProject(ctx.tx, projectId);
          const setting = settingForRead(ctx.tx);
          requireRevision(setting, input.revision);
          const connection: SavedConnection = { id, account, ...identity };
          const projects = { ...setting.projects, [projectId]: id };
          const withConnection = {
            ...setting,
            connections: [...setting.connections, connection],
          };
          const retired = retireUnused(
            withConnection,
            projects,
            setting.pendingDeletion.filter((pending) => pending !== account),
          );
          const saved = {
            ...setting,
            ...retired,
            revision: setting.revision + 1,
            projects,
          };
          setAppSetting(ctx, SETTING_KEY, saved);
          ctx.emit({
            type: EventType.SettingsChanged,
            entityType: 'app_setting',
            entityId: SETTING_KEY,
          });
          return saved;
        });
        cleanup();
        deps.changed?.(projectId);
        return dtoOf(next, projectId);
      }

      const next = state.write((ctx) => {
        getProject(ctx.tx, projectId);
        const read = readSetting(ctx.tx);
        if (read.kind === 'invalid') throw invalidMetadata();
        const setting = read.kind === 'valid' ? read.setting : EMPTY_SETTING;
        requireRevision(setting, input.revision);
        let projects = { ...setting.projects };
        if (input.action === 'select') {
          const selected = setting.connections.find(
            (connection) => connection.id === input.connectionId,
          );
          if (selected === undefined || setting.pendingDeletion.includes(selected.account))
            throw new ConflictError(
              'That Linear connection is no longer available. Reload and choose again.',
            );
          projects[projectId] = selected.id;
        } else {
          if (read.kind === 'absent') return setting;
          projects = Object.fromEntries(
            Object.entries(projects).filter(([candidate]) => candidate !== projectId),
          );
        }
        const retired = retireUnused(setting, projects, setting.pendingDeletion);
        const saved = {
          ...setting,
          ...retired,
          revision: setting.revision + 1,
          projects,
        };
        setAppSetting(ctx, SETTING_KEY, saved);
        ctx.emit({
          type: EventType.SettingsChanged,
          entityType: 'app_setting',
          entityId: SETTING_KEY,
        });
        return saved;
      });
      cleanup();
      deps.changed?.(projectId);
      return dtoOf(next, projectId);
    },
    async checkLinearReads(projectId) {
      const captured = captureConnection(state, projectId);
      if (captured === null)
        throw new ConflictError('Add or select a Linear read connection before checking issues.');
      const { client } = await verifiedClient(captured);
      const teams = await upstreamRead(() => client.teams());
      requireCurrent(state, captured);
      const links = projectLinks(state, projectId);
      const issues = await upstreamRead(() => client.issues(links.map((link) => link.issueId)));
      requireCurrent(state, captured);
      const currentLinks = projectLinks(state, projectId);
      if (JSON.stringify(currentLinks) !== JSON.stringify(links)) throw changed();
      const byId = new Map(issues.map((issue) => [issue.id, issue]));
      return {
        revision: captured.revision,
        teams: teams.map((team) => ({
          ...team,
          states: [...team.states].sort((a, b) => a.position - b.position),
        })),
        links: links.map(({ taskId, key, issueId }) => ({
          taskId,
          key,
          issue: byId.get(issueId) ?? null,
        })),
      };
    },
    async snapshot(taskId) {
      const task = getTask(state.db, taskId);
      let captured: CapturedConnection | null;
      try {
        captured = captureConnection(state, task.projectId);
      } catch (error) {
        return { kind: 'missing', reason: safeReadFailure(error) };
      }
      const link = linearLinkOf(state.db, taskId)?.link;
      if (captured === null || link === undefined) return null;
      const capturedLink: CapturedLink = {
        ...captured,
        taskId,
        key: link.id,
        issueId: link.issueId,
      };
      const blocked = reporterBlockedBy(state.db, task.projectId);
      if (blocked !== null) return { kind: 'missing', reason: blocked };
      try {
        const { client } = await verifiedClient(captured);
        if (!linkStillCurrent(state, capturedLink)) throw changed();
        const blockedAfterIdentity = reporterBlockedBy(state.db, task.projectId);
        if (blockedAfterIdentity !== null) return { kind: 'missing', reason: blockedAfterIdentity };
        const snapshot = await client.snapshot(link.issueId, captured.connection.workspaceId);
        if (!linkStillCurrent(state, capturedLink)) throw changed();
        const blockedAfterSnapshot = reporterBlockedBy(state.db, task.projectId);
        if (blockedAfterSnapshot !== null) return { kind: 'missing', reason: blockedAfterSnapshot };
        return snapshot;
      } catch (error) {
        return { kind: 'missing', reason: safeReadFailure(error) };
      }
    },
  };
}
