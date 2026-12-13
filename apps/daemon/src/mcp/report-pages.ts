import {
  PageRoute,
  REPORTED_ROUTES_MAX,
  routeUrl,
  StoryStatus,
  type AppUrl,
  type PageStory,
  type StoryAnswer,
  type StoryStep,
  type StoryTarget,
} from '@10db/contracts';
import { keptRoute, pageRouteLoads } from '../pictures';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10 "Which pages": what
// report_pages keeps of the routes an agent names. The browser loads each one signed in as the
// builder's dev login, so an agent must not be able to name any path at all: that would make 10db a
// confused deputy, doing a signed-in GET (one that changes data, say) the agent cannot do itself. A
// route is kept only as a page area's route (`keptRoute`). A turn (a pass page) or a run (a task
// outside a pass) keeps at most REPORTED_ROUTES_MAX of them.

export interface ReportedRoutes {
  readonly accepted: string[];
  readonly refused: { readonly route: string; readonly reason: string }[];
}

/**
 * Judges `routes` for a turn or run that already keeps `kept`; `refusal` refuses every route with
 * why, for a task 10db takes no pictures of. A route kept already is accepted again and not counted.
 */
export function judgeReportedRoutes(input: {
  readonly appUrl: AppUrl | null;
  /** The routes of the project's page areas. */
  readonly areaRoutes: readonly string[];
  readonly refusal: string | null;
  readonly per: 'turn' | 'run';
  readonly kept: readonly string[];
  readonly routes: readonly string[];
}): ReportedRoutes {
  const accepted: string[] = [];
  const refused: { route: string; reason: string }[] = [];
  const kept = new Set(input.kept);
  for (const route of input.routes) {
    const refuse = (reason: string): void => {
      refused.push({ route, reason });
    };
    if (input.refusal !== null) refuse(input.refusal);
    else if (input.appUrl === null)
      refuse('This project has no app address, so 10db takes no pictures of it.');
    else if (!PageRoute.safeParse(route).success || routeUrl(input.appUrl, route) === null)
      refuse(
        'Not a path on the app: a route starts with one /, such as /people/42 or /people?tab=all, with no host, #, \\ or space.',
      );
    else if (!pageRouteLoads(route))
      refuse('Name the route with its parameter filled in, such as /people/42, not /people/[id].');
    else {
      const page = keptRoute(input.areaRoutes, route);
      if (page === null)
        refuse(
          `This is not a page area's route, so 10db does not load it: name a page area's route, each parameter one plain value of letters, digits, _ or - (${input.areaRoutes.join(', ') || 'this project has none'}).`,
        );
      else if (kept.has(page)) accepted.push(page);
      else if (kept.size >= REPORTED_ROUTES_MAX)
        refuse(
          `This ${input.per} already names four routes for its pictures, the most it may: this one is not loaded.`,
        );
      else {
        kept.add(page);
        accepted.push(page);
      }
    }
  }
  return { accepted: [...new Set(accepted)], refused };
}

/** The strings of a target a page's text could match: what the outbound scan reads. */
function targetStrings(target: StoryTarget | undefined): string[] {
  if (target === undefined) return [];
  if ('role' in target) return [target.name];
  if ('label' in target) return [target.label];
  if ('text' in target) return [target.text];
  return [target.testId];
}

/** Why a step may not run, in a fixed sentence that never quotes what the step holds; null when it may. */
function refusalOfStep(
  step: StoryStep,
  areaRoutes: readonly string[],
  flagged: (text: string) => boolean,
): string | null {
  if (step.action === 'goto' && keptRoute(areaRoutes, step.route) === null)
    return "its route is not a page area's route";
  if (flagged(step.caption)) return 'the outbound scan flagged its caption';
  if ((step.action === 'fill' || step.action === 'select') && flagged(step.value))
    return 'the outbound scan flagged its value';
  const target = 'target' in step ? step.target : undefined;
  if (targetStrings(target).some(flagged)) return 'the outbound scan flagged its target';
  return null;
}

/**
 * Judges a call's stories: a story is kept when it starts on a kept route and every step stays on the
 * page areas and carries no text the outbound scan flags. The agent's steps drive the builder's signed-in
 * browser, so a refusal names only the step's number and kind, never the text it held.
 */
export function judgeStories(input: {
  readonly stories: readonly PageStory[];
  readonly accepted: readonly string[];
  readonly areaRoutes: readonly string[];
  readonly flagged: (text: string) => boolean;
}): {
  readonly kept: { readonly route: string; readonly steps: readonly StoryStep[] }[];
  readonly refused: StoryAnswer[];
} {
  const kept: { route: string; steps: readonly StoryStep[] }[] = [];
  const refused: StoryAnswer[] = [];
  for (const story of input.stories) {
    const refuse = (why: string): void => {
      refused.push({ route: story.route, status: StoryStatus.Refused, steps: [], why });
    };
    const route = keptRoute(input.areaRoutes, story.route);
    if (route === null || !input.accepted.includes(route)) {
      refuse(
        'The story starts on a route that is not kept for this call: it is not a page area, this step is read-only, no turn is open, or four routes are already named.',
      );
      continue;
    }
    let why: string | null = null;
    for (const [index, step] of story.steps.entries()) {
      const reason = refusalOfStep(step, input.areaRoutes, input.flagged);
      if (reason !== null) {
        why = `Step ${String(index + 1)} (${step.action}): ${reason}.`;
        break;
      }
    }
    // What a story ends on is its proof: a click can leave any page resting, so the last step has to wait for
    // the thing that shows the change, which the replay checks again as it draws the result.
    if (why === null && story.steps.at(-1)?.action !== 'wait_for')
      why =
        'A story must end with a wait_for that names what shows the change: the control, tab panel or dialog it is in.';
    if (why !== null) refuse(why);
    else kept.push({ route, steps: story.steps });
  }
  return { kept, refused };
}
