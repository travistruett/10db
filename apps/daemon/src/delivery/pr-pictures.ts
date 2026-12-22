import {
  PageAnswer,
  PictureFormat,
  PictureVerdict,
  ScreenKind,
  StepRole,
  StepStatus,
  STORY_FAILURE_TEXT,
  StoryFailure,
  type TaskPictureVerdict,
  type TaskScreenDto,
  type TaskScreenId,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getPictureVerdict,
  getTaskScreenRow,
  getWorkstreamRow,
  listPairedScreenRows,
  listPairedScreenRowsWithText,
  listPictureComposites,
  listTaskScreens,
  type DbReader,
  type PictureCompositeRow,
} from '@10db/db';
import { isAppNotReady, runPageReports, shownText, taskStories } from '../pictures';
import { SECRET_PATTERN_NAMES, scanOutbound } from '../stakeholders';

// Decision 2026-11-12-a-pass-pull-request-can-show-before-and-after-pictures: with the project's
// setting on, a pass's pull request shows each signed-off page's first before and last after, side by
// side, from a commit of those files alone on a `10db-pictures/<pass>` branch of origin. Which routes show,
// and with what, is the task's stored verdict (decision
// decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md): a changed page shows its before and
// after, a page with no before its after alone, and a page that looks the same or never finished loading
// is named in a line, not pictured. A changed route is one composite image (`pictures/composite.ts`) with its
// caption, the same change in several looks of the route named in it; the raw pair is its fallback.
// A task whose QA says nothing changed on screen is pictured nowhere. A finished task's own destinations
// also leave out a lone after: with no before, only a replayed story shows what the change is.

/** One picture on the pictures branch: its file name there and the row it comes from. */
export interface PlannedPicture {
  readonly name: string;
  readonly screen: TaskScreenDto;
}

/** A route's one image as the destinations post it: a changed route's composite, or a replayed story's GIF. */
export interface PlannedComposite {
  readonly name: string;
  readonly storedPath: string;
  /** A GIF's file name ends in `.gif`, so its destinations name it as one. */
  readonly format: PictureFormat;
  /** What changed, in words; null when only pixels did. */
  readonly caption: string | null;
  /** The other looks of the route that changed the same way; null for none. */
  readonly alsoIn: string | null;
}

/** One route of a page, with its before and after. */
export interface PagePicturePair {
  readonly title: string;
  readonly route: string;
  readonly before: PlannedPicture | null;
  /** Null only for a before shown while its task's after is still to come. */
  readonly after: PlannedPicture | null;
  /**
   * The route's verdict. `after_only`: no usable before, so the after is shown alone. A `same` or `unsettled`
   * route is planned only when a replayed story's GIF stands for it.
   */
  readonly verdict: PictureVerdict;
  /** Why a route has no before; null for a changed one. */
  readonly why: string | null;
  /** The one image of a changed route; null for a route without one, whose before and after are posted. */
  readonly composite: PlannedComposite | null;
}

/**
 * A task's pictures and verdict as the plan reads them. Its verdict counts only when it was made for the
 * newest after; a task with a newer after and no verdict yet is `pending`, and nothing of it is posted until
 * the verdict is made, except an after taken before verdicts existed (no `pageTime`), which pairs as it was.
 */
export function pageScreensOf(
  db: DbReader,
  task: Pick<TaskDto, 'id' | 'title' | 'workstreamId'>,
): PageScreens {
  const newest = listPairedScreenRows(db, task.id).findLast((r) => r.kind === ScreenKind.After);
  const stored = getPictureVerdict(db, task.id);
  const verdict = newest !== undefined && stored?.afterId === newest.id ? stored : null;
  const stories = taskStories(db, task.id);
  /** Which of `routes` this after says nothing of; none while there is no verdict to miss them. */
  const without = (routes: Iterable<string>): string[] =>
    verdict === null
      ? []
      : [...new Set(routes)].filter(
          (route) => routeMayLeave(route) && !verdict.routes.some((r) => r.route === route),
        );
  return {
    title: task.title,
    screens: listTaskScreens(db, task.id),
    composites: verdict === null ? [] : listPictureComposites(db, task.id),
    verdict,
    heldRoutes: secretRoutes(db, task.id),
    missingStories: without(stories.keys()),
    missingRoutes: without(
      // A page reported once the after was taken was never asked for.
      runPageReports(db, task.id).flatMap((r) =>
        stories.has(r.route) || newest === undefined || r.createdAt > newest.createdAt
          ? []
          : [r.route],
      ),
    ),
    pending: newest !== undefined && verdict === null && newest.pageTime !== null,
    answer: pageAnswerOf(db, task.workstreamId),
  };
}

/** The task's routes whose before or after text holds a secret, as a replay's page is judged. */
function secretRoutes(db: DbReader, taskId: TaskId): string[] {
  const held = listPairedScreenRowsWithText(db, taskId).filter(
    ({ ariaText }) =>
      ariaText !== null &&
      scanOutbound(shownText(ariaText)).some((hit) => SECRET_PATTERN_NAMES.includes(hit.pattern)),
  );
  return [...new Set(held.map((row) => row.route))];
}

/** What the run's finished QA step said of the screens; null when it said nothing or has not finished. */
function pageAnswerOf(db: DbReader, run: WorkstreamId | null): PageAnswer | null {
  if (run === null) return null;
  const qa = getWorkstreamRow(db, run).steps.findLast((s) => s.role === StepRole.Qa);
  return qa?.status === StepStatus.Done ? (qa.result?.pageAnswer ?? null) : null;
}

export interface PageScreens {
  /** Routes whose before or after shows what looks like a secret: no still of them leaves the Mac. */
  readonly heldRoutes?: readonly string[];
  /** A current story for which another route's after was the only evidence. */
  readonly missingStories?: readonly string[];
  /** The other routes the run reported that gave no after picture, where another route did. */
  readonly missingRoutes?: readonly string[];
  readonly title: string;
  /** What its QA step said in place of a story: nothing changed on screen, or the replay is waived. */
  readonly answer: PageAnswer | null;
  /** The page's pictures, oldest first. */
  readonly screens: readonly TaskScreenDto[];
  /** The composites made with its verdict. */
  readonly composites: readonly PictureCompositeRow[];
  /** What its newest after came to; null when none was made for it. */
  readonly verdict: TaskPictureVerdict | null;
  /** Its newest after has no verdict yet: nothing of the task is posted. */
  readonly pending: boolean;
}

/** What is said of the routes that are not pictured as a pair. */
export interface PictureNotes {
  readonly same: readonly { readonly title: string; readonly route: string }[];
  readonly afterOnly: readonly {
    readonly title: string;
    readonly route: string;
    readonly why: string;
  }[];
  /** Routes whose page never finished loading, with what kept it from it. */
  readonly loading: readonly {
    readonly title: string;
    readonly route: string;
    readonly reason: string;
  }[];
  /** Routes whose replayed story was not shown, with the step that stopped it and why. */
  readonly stepsFailed: readonly {
    readonly title: string;
    readonly route: string;
    readonly failedStep: number | null;
    /** A fixed sentence (`STORY_FAILURE_TEXT`), never page text; null when none was kept. */
    readonly why: string | null;
  }[];
  /** Routes of a task whose QA says nothing changed on screen; `differs`, when the comparison says otherwise. */
  readonly unchanged?: readonly { readonly route: string; readonly differs: boolean }[];
  /** Routes of a task whose QA waived the replay, and none was replayed. */
  readonly waived?: readonly { readonly route: string }[];
  /** Reported routes whose page gave no after picture. */
  readonly unopened?: readonly { readonly route: string }[];
  /** Routes held back for what their page shows. */
  readonly held?: readonly { readonly route: string }[];
  /** A finished task's routes with no before and no replayed story, so no picture of them is posted. */
  readonly unproven?: readonly { readonly route: string; readonly why: string }[];
}

/** A route as a file name's word: `/settings/[id]` is `settings-id`, `/` is `home`. */
function routeWord(route: string): string {
  if (!routeMayLeave(route)) return 'route-withheld';
  const word = route
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return word === '' ? 'home' : word;
}

/** A product route may look like a file path; only another outbound finding makes its metadata private. */
const routeMayLeave = (route: string): boolean =>
  scanOutbound(route).every((hit) => hit.pattern === 'file_path');

const pictureName = (
  index: number,
  route: string,
  kind: string,
  format: PictureFormat = PictureFormat.Png,
): string => `${String(index + 1)}-${routeWord(route)}-${kind}.${format}`;

/**
 * The pictures each page's pull request shows: per route of the page's verdict, the changed ones' before and
 * after and the after of those with no before. A page with no current verdict falls back to its first
 * before and last after in the viewport and theme the route was first pictured in, with a pair that is
 * the same file left out.
 */
export function picturePlan(pages: readonly PageScreens[]): PagePicturePair[] {
  return pages.flatMap(pagePlan);
}

/** A replay belongs to a particular after and look. The still itself can be unsettled. */
function stepsFor(
  page: PageScreens,
  r: TaskPictureVerdict['routes'][number],
): PictureCompositeRow | undefined {
  if (!routeMayLeave(r.route) || r.steps?.shown !== true) return undefined;
  return page.composites.find(
    (c) =>
      c.route === r.route &&
      c.afterId === r.afterId &&
      c.viewport.width === r.viewport.width &&
      c.viewport.height === r.viewport.height &&
      c.theme === r.theme &&
      c.format === PictureFormat.Gif,
  );
}

/** One page's part of the plan; `index` is its place among the pages, which its file names carry. */
function pagePlan(page: PageScreens, index: number): PagePicturePair[] {
  const name = (route: string, kind: string, format: PictureFormat = PictureFormat.Png) =>
    pictureName(index, route, kind, format);
  const byId = (id: string | null): TaskScreenDto | undefined =>
    id === null ? undefined : page.screens.find((s) => s.id === id);
  const { verdict } = page;
  if (page.pending || page.answer === PageAnswer.Unchanged) return [];
  if (verdict !== null)
    return verdict.routes.flatMap((r): PagePicturePair[] => {
      if (!routeMayLeave(r.route)) return [];
      const after = byId(r.afterId);
      const before = byId(r.beforeId);
      const steps = stepsFor(page, r);
      const held = page.heldRoutes?.includes(r.route) === true;
      if (steps !== undefined)
        return [
          {
            title: page.title,
            route: r.route,
            before:
              r.verdict === PictureVerdict.Changed && before !== undefined && !held
                ? { name: name(r.route, 'before'), screen: before }
                : null,
            after:
              after === undefined || held ? null : { name: name(r.route, 'after'), screen: after },
            verdict: r.verdict,
            why: r.reason,
            composite: {
              name: name(r.route, 'steps', PictureFormat.Gif),
              storedPath: steps.storedPath,
              format: PictureFormat.Gif,
              caption: steps.caption,
              alsoIn: null,
            },
          },
        ];
      if (
        held ||
        after === undefined ||
        (r.verdict !== PictureVerdict.Changed && r.verdict !== PictureVerdict.AfterOnly)
      )
        return [];
      const pair = {
        title: page.title,
        route: r.route,
        before:
          r.verdict === PictureVerdict.Changed && before !== undefined
            ? { name: name(r.route, 'before'), screen: before }
            : null,
        after: { name: name(r.route, 'after'), screen: after },
        verdict: r.verdict,
        why: r.reason,
        composite: null,
      };
      // A changed route with composites is posted as one image for each change, never as its raw pair.
      const made =
        r.verdict === PictureVerdict.Changed
          ? page.composites.filter((c) => c.route === r.route && c.format === PictureFormat.Png)
          : [];
      return made.length === 0
        ? [pair]
        : made.map((c, at) => ({
            ...pair,
            composite: {
              name: name(r.route, at === 0 ? 'change' : `change-${String(at + 1)}`),
              storedPath: c.storedPath,
              format: c.format,
              caption: c.caption,
              alsoIn: c.alsoIn,
            },
          }));
    });
  const routes = [...new Set(page.screens.map((s) => s.route))].filter(
    (route) => routeMayLeave(route) && page.heldRoutes?.includes(route) !== true,
  );
  return routes.flatMap((route) => {
    const first = page.screens.find((s) => s.route === route);
    if (first === undefined) return [];
    const same = page.screens.filter(
      (s) =>
        s.route === route &&
        s.viewport.width === first.viewport.width &&
        s.viewport.height === first.viewport.height &&
        s.theme === first.theme,
    );
    const before = same.find((s) => s.kind === ScreenKind.Before);
    const after = same.findLast((s) => s.kind === ScreenKind.After);
    if (before === undefined && after === undefined) return [];
    if (before?.sha256 === after?.sha256) return [];
    // A task whose after is not taken yet (a local copy, until it lands) shows its before alone.
    return [
      {
        title: page.title,
        route,
        before: before === undefined ? null : { name: name(route, 'before'), screen: before },
        after: after === undefined ? null : { name: name(route, 'after'), screen: after },
        verdict: before === undefined ? PictureVerdict.AfterOnly : PictureVerdict.Changed,
        why: before === undefined ? 'no before was taken' : null,
        composite: null,
      },
    ];
  });
}

/** A page as it reads with no recorded story: the pictures of each route themselves. */
function withoutSteps(page: PageScreens): PageScreens {
  return { ...page, composites: page.composites.filter((c) => c.format !== PictureFormat.Gif) };
}

/** Whether a replayed story's GIF stands for a route of these pages. */
const replayed = (pages: readonly PageScreens[], route?: string): boolean =>
  pages.some((page) =>
    page.verdict?.routes.some(
      (r) => (route === undefined || route === r.route) && stepsFor(page, r) !== undefined,
    ),
  );

/** A finished task pictures a route with no before only by its replayed story: a lone after shows no change. */
export const showsAChange = (pair: PagePicturePair): boolean =>
  pair.verdict !== PictureVerdict.AfterOnly || pair.composite?.format === PictureFormat.Gif;

/** A finished task's notes: "after only" is said only of a route its story stands for; the rest are not pictured. */
export function taskNotes(pages: readonly PageScreens[], notes: PictureNotes): PictureNotes {
  return {
    ...notes,
    afterOnly: notes.afterOnly.filter((n) => replayed(pages, n.route)),
    unproven: notes.afterOnly.filter((n) => !replayed(pages, n.route)),
  };
}

/** An image of a Slack post, and what a line about it calls it. */
export interface SlackImage extends PostedImage {
  readonly what: 'the before' | 'the after' | 'the comparison' | 'the steps';
}

/** A route's pictures as Slack posts them. */
export interface SlackRoute {
  readonly route: string;
  /** Its comparisons, else its before and after, else its after alone: each is sent whole or not at all. */
  readonly stills: readonly (readonly SlackImage[])[];
  /** Its replayed story's GIF; null for none. */
  readonly steps: SlackImage | null;
}

/** A pair's images, or a composite's one; a raw pair's title says which side it is. */
function slackImages(pair: PagePicturePair): SlackImage[] {
  const images = postedImages([pair]);
  if (pair.composite !== null) {
    const what = pair.composite.format === PictureFormat.Gif ? 'the steps' : 'the comparison';
    return images.map((image) => ({ ...image, what }));
  }
  return images.map((image, at) =>
    pair.before !== null && at === 0
      ? { ...image, title: `Before · ${image.title}`, what: 'the before' as const }
      : { ...image, title: `After · ${image.title}`, what: 'the after' as const },
  );
}

/**
 * What Slack posts of each page. A changed route shows its before and after, as the composites made of it or the
 * two pictures, and its story's GIF beside them. A route with no before shows its GIF, else its after. A route
 * that looks the same or whose app was not ready shows its GIF only, a page with no verdict yet nothing, and a
 * route with no after never its before alone.
 */
export function slackPlan(
  pages: readonly PageScreens[],
  keep: (pair: PagePicturePair) => boolean = () => true,
): SlackRoute[] {
  return pages.flatMap((page, index) => {
    const withAfter = (p: PagePicturePair): boolean => p.after !== null && keep(p);
    const planned = pagePlan(page, index).filter(keep);
    const still = pagePlan(withoutSteps(page), index).filter(withAfter);
    const stories = planned.filter((p) => p.composite?.format === PictureFormat.Gif);
    return [
      ...new Set(
        planned
          .filter((p) => p.after !== null || p.composite?.format === PictureFormat.Gif)
          .map((p) => p.route),
      ),
    ].map((route): SlackRoute => {
      const story = stories.find((p) => p.route === route);
      return {
        route,
        stills: still
          .filter(
            (p) =>
              p.route === route && (story === undefined || p.verdict === PictureVerdict.Changed),
          )
          .map(slackImages),
        steps: story === undefined ? null : (slackImages(story)[0] ?? null),
      };
    });
  });
}

/** The routes of a Slack post that have no before to show, each with why, whether a GIF stands for it or not. */
export function slackAfterOnly(pages: readonly PageScreens[]): PictureNotes['afterOnly'] {
  return pictureNotes(pages.map(withoutSteps)).afterOnly;
}

/** Whether a page's after showed the app's own error or loading state, so it is taken again, replayed or not. */
export function appNotReadyIn(pages: readonly PageScreens[]): boolean {
  return pages.some(
    (page) =>
      !page.pending &&
      page.answer !== PageAnswer.Unchanged &&
      page.verdict?.routes.some(
        (r) =>
          routeMayLeave(r.route) &&
          r.verdict === PictureVerdict.Unsettled &&
          isAppNotReady(r.reason),
      ) === true,
  );
}

/**
 * What Slack says beside a task's pictures: QA's word that nothing changed or that it waived the replay, the
 * changed routes when the task has no replay, the routes with no before and why, the routes that look the same (and,
 * when nothing else is pictured, that the change was not), the steps of a story that were not shown, an app that
 * was not ready, and any other page that did not settle.
 */
export function slackNoteLines(pages: readonly PageScreens[]): string[] {
  const noStory: string[] = [];
  const notReady: string[] = [];
  const other: PictureNotes['loading'][number][] = [];
  for (const page of pages) {
    if (page.pending || page.verdict === null || page.answer === PageAnswer.Unchanged) continue;
    // A replay can start on a list and show a change pictured on a different route.
    const missingStory = page.answer !== PageAnswer.Waived && !replayed([page]);
    for (const r of page.verdict.routes) {
      if (!routeMayLeave(r.route)) continue;
      if (r.verdict === PictureVerdict.Unsettled) {
        if (replayed([page], r.route)) continue;
        const reason = r.reason ?? 'still loading';
        if (isAppNotReady(reason)) notReady.push(`${routeCode(r.route)} (${reasonWords(reason)})`);
        else other.push({ title: page.title, route: r.route, reason });
        // A route with no before is said on its own line, and a waived replay has its own too.
      } else if (r.verdict === PictureVerdict.Changed && r.steps === null && missingStory)
        noStory.push(routeCode(r.route));
    }
  }
  const notes = pictureNotes(pages);
  return [
    ...noStory.map((route) => `No story was recorded for ${route}`),
    ...stepsLines(notes),
    ...(notReady.length > 0
      ? [
          `The app was not ready: ${notReady.join(', ')}. No picture was taken; 10db will try again a few times`,
        ]
      : []),
    ...noteLines(
      taskNotes(pages, {
        ...notes,
        afterOnly: slackAfterOnly(pages),
        loading: other,
        stepsFailed: [],
      }),
      'Replay',
    ),
    ...(notes.same.length > 0 && slackPlan(pages, showsAChange).length === 0
      ? ['The change was not pictured']
      : []),
  ];
}

/** One image a destination posts, and what it says of itself. */
export interface PostedImage {
  /** The file name it is posted under. */
  readonly name: string;
  /** What it is, in a few words: the route, and what changed. */
  readonly label: string;
  /** A title for destinations that show one: the page and its route. */
  readonly title: string;
  /** What a screen reader says: what it shows and what changed. */
  readonly alt: string;
  /** Its file: a picture row's, or a composite's own path. */
  readonly file: { readonly screen: TaskScreenId } | { readonly path: string };
}

/** The most images one post carries; the rest are counted. */
export const MAX_POSTED_IMAGES = 4;

/**
 * The images a plan posts, in order: a changed route's composite, else its before and after, and a route with no
 * before its after.
 */
export function postedImages(plan: readonly PagePicturePair[]): PostedImage[] {
  return plan.flatMap((pair): PostedImage[] => {
    if (!routeMayLeave(pair.route)) return [];
    // Slack shows the title and alt text as plain text, so they are not Markdown-escaped; the label goes to Linear.
    const title = `${pair.title}: ${pair.route}`;
    const { composite } = pair;
    if (composite !== null) {
      const plain = [composite.caption, composite.alsoIn].filter((w) => w !== null);
      const said = plain.map(markdownText);
      const route = markdownText(pair.route);
      if (composite.format === PictureFormat.Gif)
        return [
          {
            name: composite.name,
            label: `${route}: ${['steps', ...said].join(', ')}`,
            title,
            alt: `Steps on ${pair.route}, the result first`,
            file: { path: composite.storedPath },
          },
        ];
      return [
        {
          name: composite.name,
          label: said.length === 0 ? route : `${route}: ${said.join(', ')}`,
          title,
          alt: `Before and after of ${pair.route}${plain.length === 0 ? '' : `: ${plain.join(', ')}`}`,
          file: { path: composite.storedPath },
        },
      ];
    }
    return [
      ...(pair.before === null ? [] : [{ kind: 'Before', picture: pair.before }]),
      ...(pair.after === null ? [] : [{ kind: 'After', picture: pair.after }]),
    ].map(({ kind, picture }) => ({
      name: picture.name,
      label: `${kind}, ${markdownText(pair.route)}`,
      title,
      alt: `${kind} of ${pair.route}`,
      file: { screen: picture.screen.id },
    }));
  });
}

/** Where an image's file is: the composite's own path, or the picture row's. */
export function imagePath(db: DbReader, image: Pick<PostedImage, 'file'>): string {
  return 'path' in image.file
    ? image.file.path
    : getTaskScreenRow(db, image.file.screen).storedPath;
}

/** The routes the plan does not picture as a pair: those that look the same, have no before, or never loaded. */
export function pictureNotes(pages: readonly PageScreens[]): PictureNotes {
  const same: PictureNotes['same'][number][] = [];
  const loading: PictureNotes['loading'][number][] = [];
  const stepsFailed: PictureNotes['stepsFailed'][number][] = [];
  const unchanged: NonNullable<PictureNotes['unchanged']>[number][] = [];
  const waived: NonNullable<PictureNotes['waived']>[number][] = [];
  const unopened: NonNullable<PictureNotes['unopened']>[number][] = [];
  const held: NonNullable<PictureNotes['held']>[number][] = [];
  for (const page of pages) {
    const { verdict } = page;
    if (verdict === null) continue;
    if (page.answer === PageAnswer.Unchanged) {
      unchanged.push(
        ...verdict.routes.map((r) => ({
          route: r.route,
          differs: r.verdict === PictureVerdict.Changed,
        })),
      );
      continue;
    }
    unopened.push(...(page.missingRoutes ?? []).map((route) => ({ route })));
    for (const route of page.heldRoutes ?? []) if (!replayed([page], route)) held.push({ route });
    for (const route of page.missingStories ?? []) {
      if (routeMayLeave(route))
        stepsFailed.push({
          title: page.title,
          route,
          failedStep: null,
          why: STORY_FAILURE_TEXT[StoryFailure.NoAfter],
        });
    }
    if (page.answer === PageAnswer.Waived && !replayed([page]))
      waived.push(...verdict.routes.map((r) => ({ route: r.route })));
    for (const r of verdict.routes) {
      if (!routeMayLeave(r.route)) continue;
      if (r.steps?.shown === false)
        stepsFailed.push({
          title: page.title,
          route: r.route,
          failedStep: r.steps.failedStep,
          why: r.steps.why === null ? null : STORY_FAILURE_TEXT[r.steps.why],
        });
      // A route a GIF stands for is not also said to look the same or to be loading.
      if (stepsFor(page, r) !== undefined) continue;
      if (r.verdict === PictureVerdict.Same) same.push({ title: page.title, route: r.route });
      if (r.verdict === PictureVerdict.Unsettled)
        loading.push({ title: page.title, route: r.route, reason: r.reason ?? 'still loading' });
    }
  }
  return {
    same,
    afterOnly: picturePlan(pages).flatMap((pair) =>
      // A route a GIF shows already is not said to have only an after.
      pair.verdict === PictureVerdict.AfterOnly &&
      pair.why !== null &&
      pair.composite?.format !== PictureFormat.Gif
        ? [{ title: pair.title, route: pair.route, why: pair.why }]
        : [],
    ),
    loading,
    stepsFailed,
    unchanged,
    waived,
    unopened,
    held,
  };
}

/** QA's word in place of a picture, for a task with no route to name. */
export const NOTHING_CHANGED_TEXT = 'QA says nothing changed on screen, so no picture is posted';

/** How long a page gets to settle, as the words say it. */
export const SETTLE_SECONDS = 15;

/** What a settle reason says in words; a reason that is already a sentence is said as it is. */
const REASON_WORDS: Readonly<Record<string, string>> = {
  'busy marker': 'a loading indicator was still showing',
  animation: 'an animation never stopped',
  'ready selector missing': 'its ready selector never showed',
  'still changing': 'the page kept changing',
  'app error': 'the app showed an error',
  'failed call': 'a request of the app failed',
  'loading text': 'the page still said it was loading',
};

/** A settle reason in words; one that is already a sentence is said as it is. */
const reasonWords = (reason: string): string => REASON_WORDS[reason] ?? reason;

/** The lines for the steps of a story that were not shown. */
function stepsLines(notes: Pick<PictureNotes, 'stepsFailed'>): string[] {
  return notes.stepsFailed.map((n) => {
    const why = n.why === null ? '' : `: ${n.why}`;
    return n.failedStep === null
      ? `Steps on ${routeCode(n.route)} were not shown${why}`
      : `Steps on ${routeCode(n.route)}: step ${String(n.failedStep)} failed${why}`;
  });
}

/**
 * A route as a Markdown code span. A backtick is dropped, as `branchCode` drops one, so a route can never close
 * the span and write Markdown of its own into a pull request, a Slack post or a Linear comment.
 */
export function routeCode(route: string): string {
  if (!routeMayLeave(route)) return '`route withheld`';
  return `\`${route.replace(/`/g, '')}\``;
}

/**
 * Text from a page, a task or a caption as plain Markdown text: the characters Markdown reads are backslash-escaped,
 * newlines become spaces and an `@` is broken so it names nobody, so a page's words can never write Markdown or
 * mention a person in a pull request, a Slack post or a Linear comment.
 */
export function markdownText(text: string): string {
  return text
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/[\\[\]()!*_`<>#|&~]/g, (c) => `\\${c}`)
    .replace(/@/g, '@\u200b');
}

/**
 * The words for the routes that are not shown as a changed pair, one line for each kind that has any:
 * Markdown that Slack, GitHub and Linear all read (the routes are in code spans).
 */
export function noteLines(notes: PictureNotes, afterOnlyLabel = 'After only'): string[] {
  const safe = <T extends { readonly route: string }>(list: readonly T[]): T[] =>
    list.filter((item) => routeMayLeave(item.route));
  const routes = (list: readonly { readonly route: string }[]): string =>
    [...new Set(safe(list).map((n) => n.route))].map(routeCode).join(', ');
  const same = safe(notes.same);
  const afterOnly = safe(notes.afterOnly);
  const safeLoading = safe(notes.loading);
  const safeStepsFailed = safe(notes.stepsFailed);
  const loading = new Set(safeLoading.map((n) => n.route));
  const loadingWhy = safeLoading
    .map((n) => `${routeCode(n.route)} (${reasonWords(n.reason)})`)
    .join(', ');
  const fixable = safeLoading.some((n) => n.reason === 'busy marker' || n.reason === 'animation');
  const unchanged = safe(notes.unchanged ?? []);
  const unproven = safe(notes.unproven ?? []);
  const waived = safe(notes.waived ?? []);
  const unopened = safe(notes.unopened ?? []);
  const held = safe(notes.held ?? []);
  const differs = unchanged.filter((n) => n.differs);
  const withWhy = (list: PictureNotes['afterOnly'] | NonNullable<PictureNotes['unproven']>) =>
    list.map((n) => `${routeCode(n.route)} (${n.why})`).join(', ');
  return [
    ...(unchanged.length > 0
      ? [
          `QA says nothing changed on screen at ${routes(unchanged)}, so no picture is posted${differs.length > 0 ? `; 10db's comparison differs on ${routes(differs)}` : ''}`,
        ]
      : []),
    ...(same.length > 0 ? [`Looked the same: ${routes(same)}`] : []),
    ...(afterOnly.length > 0 ? [`${afterOnlyLabel}: ${withWhy(afterOnly)}`] : []),
    ...(unproven.length > 0
      ? [`Not pictured, with no before and no verified replay: ${withWhy(unproven)}`]
      : []),
    ...(unopened.length > 0 ? [`Not pictured, its page did not open: ${routes(unopened)}`] : []),
    ...(held.length > 0
      ? [`Not pictured, the page shows what looks like a key or password: ${routes(held)}`]
      : []),
    ...(waived.length > 0
      ? [`QA waived the replay on ${routes(waived)}; the QA step summary in 10db says why`]
      : []),
    ...(loading.size > 0
      ? [
          `Not pictured, ${loading.size === 1 ? 'it' : 'they'} did not settle within ${String(SETTLE_SECONDS)} s: ${loadingWhy}${fixable ? '; set a ready selector in Settings › App Preview' : ''}`,
        ]
      : []),
    ...stepsLines({ stepsFailed: safeStepsFailed }),
  ];
}

/**
 * The first pages of `plan` whose images fit in one post (`MAX_POSTED_IMAGES`), and how many images are
 * left out; a page is shown whole or not at all.
 */
export function capPlan(plan: readonly PagePicturePair[]): {
  readonly shown: PagePicturePair[];
  readonly more: number;
} {
  const shown: PagePicturePair[] = [];
  let used = 0;
  for (const pair of plan) {
    const count = postedImages([pair]).length;
    if (used + count > MAX_POSTED_IMAGES) break;
    shown.push(pair);
    used += count;
  }
  return { shown, more: postedImages(plan).length - used };
}

/**
 * The pull request's Pictures section, its images at `sha` on `repo`; empty with nothing to show or say.
 * A route with no before shows its after alone; the notes say why. `more` counts the images left out.
 */
export function picturesSection(
  repo: string,
  sha: string,
  plan: readonly PagePicturePair[],
  notes: PictureNotes = { same: [], afterOnly: [], loading: [], stepsFailed: [] },
  more = 0,
): string {
  const safePlan = plan.filter((pair) => routeMayLeave(pair.route));
  const lines = [
    ...noteLines(notes),
    ...(more > 0
      ? [`${String(more)} more ${more === 1 ? 'picture is' : 'pictures are'} in 10db.`]
      : []),
  ];
  if (plan.length === 0 && lines.length === 0) return '';
  const cell = (picture: PlannedPicture | null, kind: 'Before' | 'After'): string =>
    picture === null
      ? `No ${kind.toLowerCase()} picture`
      : `![${kind}](https://github.com/${repo}/blob/${sha}/${picture.name}?raw=true)`;
  const pages = safePlan.map((pair) => {
    const heading = `**${markdownText(pair.title)}** ${routeCode(pair.route)}`;
    if (pair.composite === null)
      return [
        heading,
        '',
        '| Before | After |',
        '| --- | --- |',
        `| ${cell(pair.before, 'Before')} | ${cell(pair.after, 'After')} |`,
      ].join('\n');
    const said = [pair.composite.caption, pair.composite.alsoIn]
      .filter((w) => w !== null)
      .map(markdownText);
    return [
      heading,
      ...(said.length === 0 ? [] : ['', said.join(', ')]),
      '',
      `![${pair.composite.format === PictureFormat.Gif ? 'Steps' : 'Before and after'}](https://github.com/${repo}/blob/${sha}/${pair.composite.name}?raw=true)`,
    ].join('\n');
  });
  const blocks = [
    ...(pages.length > 0 ? [pages.join('\n\n')] : []),
    ...(lines.length > 0 ? [lines.join('\n\n')] : []),
  ];
  return ['## Pictures', '', blocks.join('\n\n')].join('\n');
}
