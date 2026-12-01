import { ScreenTheme, type ProjectDto, type ProjectId } from '@10db/contracts';
import { ShotOutcome, type PageCamera } from './camera';
import {
  signIn,
  SignInStep,
  type PictureSite,
  type SignInDeps,
  type SignInProject,
} from './sign-in';

// A pass's copy app is healthy only when the dev login signs in there and the first page route still
// loads signed in: an app that answers but sends the builder to a sign-in has no database behind it.

export type SignedInLoad = 'stays' | 'lands_on_sign_in' | 'unchecked';

export interface SignedInLoadDeps {
  readonly signIn: SignInDeps;
  readonly camera: Pick<PageCamera, 'shoot'>;
  readonly project: (projectId: ProjectId) => SignInProject & Pick<ProjectDto, 'screens'>;
}

/**
 * Signs the pictures browser in at the copy's own site, with the dev login run in the copy under its
 * id, and loads `route` there. `stays`: the page loaded. `lands_on_sign_in`: the dev login or the
 * browser could not sign in, or the page landed elsewhere. `unchecked`: nothing could be said.
 */
export function createSignedInLoad(
  deps: SignedInLoadDeps,
): (
  projectId: ProjectId,
  site: PictureSite,
  route: string,
  signal: AbortSignal,
) => Promise<SignedInLoad> {
  return async (projectId, site, route, signal) => {
    const project = deps.project(projectId);
    const result = await signIn(deps.signIn, project, signal, site);
    if (signal.aborted) return 'unchecked';
    if (!result.ok) return result.step === SignInStep.Setup ? 'unchecked' : 'lands_on_sign_in';
    const [viewport] = project.screens.viewports;
    const [theme] = project.screens.themes;
    const shot = await deps.camera.shoot({
      appUrl: site.appUrl,
      route,
      viewport: viewport ?? { width: 1440, height: 900 },
      theme: theme ?? ScreenTheme.Default,
      storageState: result.state,
      devUi: null,
      signal,
    });
    if (shot.outcome === ShotOutcome.Clean) return 'stays';
    return shot.outcome === ShotOutcome.Elsewhere ? 'lands_on_sign_in' : 'unchecked';
  };
}

/**
 * Loads `route` once in the pictures browser at the copy's site, with no sign-in, and answers when the
 * load ends whatever it showed. A dev server (Vite) builds a page's modules on its first load, which can
 * take most of a minute in a fresh copy: the start pays it here, so ready means the page opens at once.
 */
export function createFirstLoad(
  deps: Pick<SignedInLoadDeps, 'camera' | 'project'>,
): (projectId: ProjectId, site: PictureSite, route: string, signal: AbortSignal) => Promise<void> {
  return async (projectId, site, route, signal) => {
    const project = deps.project(projectId);
    const [viewport] = project.screens.viewports;
    const [theme] = project.screens.themes;
    await deps.camera.shoot({
      appUrl: site.appUrl,
      route,
      viewport: viewport ?? { width: 1440, height: 900 },
      theme: theme ?? ScreenTheme.Default,
      storageState: null,
      devUi: null,
      signal,
    });
  };
}
