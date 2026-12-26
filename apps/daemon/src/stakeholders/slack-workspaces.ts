import {
  ProjectSlackSetting,
  SendState,
  SlackWorkspaces,
  type ProjectId,
  type ProjectSlackDto,
  type SlackWorkspace,
} from '@10db/contracts';
import {
  getAppSetting,
  readAppSetting,
  liveSendsWhere,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';

const WORKSPACES_SETTING = 'slack.workspaces';
const projectSetting = (projectId: ProjectId): string => `slack.${projectId}`;

/** The signed-in workspaces, from the `slack.workspaces` setting; a stored value of another shape reads as none. */
export function readSlackWorkspaces(db: DbReader): SlackWorkspace[] {
  return readAppSetting(db, WORKSPACES_SETTING, SlackWorkspaces, []);
}

export function writeSlackWorkspaces(ctx: WriteContext, workspaces: SlackWorkspace[]): void {
  // Only the fields that are set: an absent one is not a Json value.
  setAppSetting(
    ctx,
    WORKSPACES_SETTING,
    workspaces.map((w) => ({
      teamId: w.teamId,
      teamName: w.teamName,
      ...(w.botUserId === undefined ? {} : { botUserId: w.botUserId }),
      ...(w.botName === undefined ? {} : { botName: w.botName }),
      ...(w.botSince === undefined ? {} : { botSince: w.botSince }),
    })),
  );
}

/** Adds the workspace, or renames its entry; its bot fields are kept (`recordBot` writes them). */
export function saveSlackWorkspace(
  ctx: WriteContext,
  workspace: { teamId: string; teamName: string },
): void {
  const all = readSlackWorkspaces(ctx.tx);
  const known = all.some((w) => w.teamId === workspace.teamId);
  writeSlackWorkspaces(
    ctx,
    known
      ? all.map((w) => (w.teamId === workspace.teamId ? { ...w, teamName: workspace.teamName } : w))
      : [...all, workspace],
  );
}

/** Drops the entry, bot record included. */
export function removeSlackWorkspace(ctx: WriteContext, teamId: string): void {
  writeSlackWorkspaces(
    ctx,
    readSlackWorkspaces(ctx.tx).filter((w) => w.teamId !== teamId),
  );
}

/** The stored binding as written, signed in or not; null for no setting or Off. */
export function boundTeam(db: DbReader, projectId: ProjectId): string | null {
  const stored = ProjectSlackSetting.safeParse(getAppSetting(db, projectSetting(projectId)));
  return stored.success ? stored.data.teamId : null;
}

/** The effective binding: the stored workspace while it is signed in; no setting, null, or signed out is Off. */
export function projectSlack(db: DbReader, projectId: ProjectId): ProjectSlackDto {
  const teamId = boundTeam(db, projectId);
  const workspace = readSlackWorkspaces(db).find((w) => w.teamId === teamId);
  // What is out counts on every path, Off and a signed-out workspace included: a change takes it back.
  const out = liveSendsWhere(db, { projectId }).filter(
    (s) => s.state === SendState.Sending || s.state === SendState.Sent,
  ).length;
  if (workspace === undefined) return { teamId: null, teamName: null, out };
  return { teamId: workspace.teamId, teamName: workspace.teamName, out };
}

export function setProjectSlack(
  ctx: WriteContext,
  projectId: ProjectId,
  teamId: string | null,
): void {
  setAppSetting(ctx, projectSetting(projectId), { teamId });
}
