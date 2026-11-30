import type { PassId } from '@10db/contracts';
import { getBatch, getPass, getProject } from '@10db/db';
import { areaMatches } from '../guard';
import { CardTier, postNotice } from '../inbox';
import { migrateAfterLanding } from './copy-landing-cards';
import type { DeliveryContext } from './context';

// Workbench-in-a-copy spec §6.4: a local close that landed in Your folder may have brought migrations
// and a dependency change with it. Neither stops the landing; the migrations go the way a local copy's
// do, and a changed manifest or lockfile says Your folder's installed packages are behind.

/** After the base moved from `from` to `to` in Your folder for the pass. Safe to run again. */
export async function afterPassLanding(
  ctx: DeliveryContext,
  passId: PassId,
  from: string,
  to: string,
  signal: AbortSignal,
): Promise<void> {
  const db = ctx.state.db;
  const pass = getPass(db, passId);
  const project = getProject(db, pass.projectId);
  await migrateAfterLanding(ctx, getBatch(db, pass.batchId), project, from, to, signal);
  let files: readonly string[];
  try {
    files = await ctx.git.filesChangedBetween(project.repoPath, from, to);
  } catch (error) {
    ctx.logger.warn(
      { passId, err: error instanceof Error ? error.message : String(error) },
      'landed dependency change not read',
    );
    return;
  }
  const globs = project.hazards.filter((h) => h.name === 'deps').flatMap((h) => h.globs);
  const deps = files.filter((f) => globs.some((g) => areaMatches(f, g)));
  if (deps.length === 0) return;
  ctx.state.write((w) => {
    postNotice(w, {
      tier: CardTier.Notice,
      projectId: project.id,
      taskId: null,
      key: `pass-deps:${passId}`,
      tone: 'warning',
      line: `UI Workbench pass "${pass.name}" changed ${project.name}'s dependencies`,
      body: `The pass landed changes to ${deps.slice(0, 6).join(', ')}${deps.length > 6 ? ` and ${String(deps.length - 6)} more` : ''}. Your folder's installed packages do not match them yet: install them before you run ${project.name}.`,
    });
  });
}
