import { StepRole, type AppUrl, type CopyId } from '@10db/contracts';
import { laneUrlTarget } from './lane-reach';

/** The builder's running app a QA step in their folder may reach and is signed in to. */
export interface BuilderApp {
  readonly appUrl: AppUrl;
  readonly port: number;
}

/**
 * The builder's app for a QA step whose checkout is the project's own folder, in no copy and no pass, on
 * a project whose app address is a loopback URL the lane browser accepts (`laneUrlTarget`); null for
 * every other session. A worktree-mode task has no copy id either, so the checkout is compared.
 */
export function builderAppFor(input: {
  readonly role: StepRole;
  readonly checkout: string;
  readonly repoPath: string;
  readonly copyId: CopyId | null;
  readonly inPass: boolean;
  readonly appUrl: AppUrl | null;
}): BuilderApp | null {
  if (input.role !== StepRole.Qa) return null;
  if (input.checkout !== input.repoPath) return null;
  if (input.copyId !== null || input.inPass) return null;
  if (input.appUrl === null) return null;
  const target = laneUrlTarget(input.appUrl);
  return target.kind === 'port' ? { appUrl: input.appUrl, port: target.port } : null;
}
