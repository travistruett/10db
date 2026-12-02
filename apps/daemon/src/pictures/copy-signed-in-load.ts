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

/** What signing in at a copy's own app and loading a page there found. */
export type SignedInLoad =
  | { readonly outcome: 'stays' }
  | { readonly outcome: 'unchecked' }
  /** The dev login or the browser could not sign in there, or the page landed elsewhere: `problem` says which. */
  | { readonly outcome: 'lands_on_sign_in'; readonly problem: string };

/** The words for a signed-in page that loaded somewhere else, as a sign-in page does. */
const LANDED_ELSEWHERE = 'the signed-in browser was sent away from the first page, as to a sign-in';

export interface SignedInLoadDeps {
  readonly signIn: SignInDeps;
  readonly camera: Pick<PageCamera, 'shoot'>;
  readonly project: (projectId: ProjectId) => SignInProject & Pick<ProjectDto, 'screens'>;
}

/** Signs in at a copy's own app and loads a page there; `copyDevLoginCommand` stands in for the project's. */
export type SignedInLoadAt = (
  projectId: ProjectId,
  site: PictureSite,
  route: string,
  signal: AbortSignal,
  copyDevLoginCommand?: string,
) => Promise<SignedInLoad>;

/**
 * Signs the pictures browser in at the copy's own site, with the copy's dev login run in the copy under
 * its id, and loads `route` there. A copy dev login not saved yet is run in place of the project's.
 */
export function createSignedInLoad(deps: SignedInLoadDeps): SignedInLoadAt {
  return async (projectId, site, route, signal, copyDevLoginCommand) => {
    const saved = deps.project(projectId);
    const project = copyDevLoginCommand === undefined ? saved : { ...saved, copyDevLoginCommand };
    const result = await signIn(deps.signIn, project, signal, site);
    if (signal.aborted) return { outcome: 'unchecked' };
    if (!result.ok)
      return result.step === SignInStep.Setup
        ? { outcome: 'unchecked' }
        : { outcome: 'lands_on_sign_in', problem: result.problem };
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
    if (shot.outcome === ShotOutcome.Clean) return { outcome: 'stays' };
    return shot.outcome === ShotOutcome.Elsewhere
      ? { outcome: 'lands_on_sign_in', problem: LANDED_ELSEWHERE }
      : { outcome: 'unchecked' };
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
