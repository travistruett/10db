import { SignInCheckState, type ProjectDto, type SignInCheckDto } from '@10db/contracts';
import { pageAreaRoutes } from './kept-route';
import { pageRouteLoads } from './picture-routes';

/** The page a check loads when the project has no page area that loads. */
const ROOT_ROUTE = '/';

/** The first page area's route that loads as it stands, else the app's root. */
export function firstRoutedPage(project: Pick<ProjectDto, 'areas'>): string {
  return pageAreaRoutes(project.areas).find(pageRouteLoads) ?? ROOT_ROUTE;
}

/** A check that could not tell, for a reason that is no fault of the dev login. */
export function uncheckedReport(at: Date, problem: string): SignInCheckDto {
  return {
    state: SignInCheckState.Unchecked,
    at: at.toISOString(),
    problem,
    exitCode: null,
    output: '',
    route: null,
    picture: null,
  };
}
