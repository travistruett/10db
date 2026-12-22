import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  BuilderOwns,
  NotFoundError,
  PageAnswer,
  ScreenKind,
  TaskId,
  TaskStatus,
  Urgency,
  type InboxItemId,
  type PassId,
  type ProjectDto,
  type ProjectId,
  type TaskDto,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAppSetting,
  getPass,
  getProject,
  getTask,
  listOpenByFoldKeyPrefix,
  listPairedScreenRows,
  listProjects,
  listTasks,
  setAppSetting,
  type Json,
} from '@10db/db';
import { CardTier, decidedByBuilder, decidedByRule, storedBody } from '../inbox';
import {
  SlackError,
  SlackFailure,
  slackRefusedToken,
  type SlackClient,
  type SlackUploadFile,
} from '../slack';
import { askBrief } from './cards';
import { raise, type DeliveryContext } from './context';
import { signedOffTasks } from './pass-signed-off';
import {
  appNotReadyIn,
  imagePath,
  NOTHING_CHANGED_TEXT,
  noteLines,
  pageScreensOf,
  pictureNotes,
  routeCode,
  showsAChange,
  slackAfterOnly,
  slackNoteLines,
  slackPlan,
  type SlackImage,
  type SlackRoute,
} from './pr-pictures';
import { passPostText, taskPostText } from './slack-picture-text';
import { noFacts, postLinkOf, taskPostFacts, type TaskPostFacts } from './slack-task-facts';

// Decision 2026-11-23-a-projects-pictures-can-go-to-its-slack-channel: with the project's setting on,
// a pass's pull request is announced once in its channel with the signed-off pages' before and after
// pictures, and a finished task outside a pass is announced once per after picture with its own. A post
// never delays or fails what it reports: it runs detached and, when it fails, leaves one Inbox item.
// Its words are `slack-picture-text.ts`'s (decisions/2026-11-26-a-slack-pictures-post-links-its-issue-and-says-how-it-went.md).

/**
 * The most files one message carries; the rest are named in it. Slack lays a message's images out as at most
 * three tiles and turns the third into "+N" from the fourth, so a fourth would hide two.
 */
const MAX_SLACK_PICTURES = 3;

/** Where a project's pictures go, when its setting is on and its workspace is still the one the channel was picked in. */
interface PictureChannel {
  readonly teamId: string;
  readonly channelId: string;
  /** When sharing was turned on; a task's pictures are posted only from then, and never with none. */
  readonly enabledAt: string | null;
}

export interface SlackPicturePostDeps extends Pick<DeliveryContext, 'state' | 'inbox' | 'logger'> {
  /** The project's channel; null when sharing is off, has no channel, or Slack is not connected for it. */
  readonly channelOf: (projectId: ProjectId) => PictureChannel | null;
  /** The client of a signed-in workspace; null when there is none. */
  readonly clientFor: (teamId: string) => SlackClient | null;
  /** Why a finished task that names a page has no pictures, or null; said once in the channel. */
  readonly skipped: (taskId: TaskId) => string | null;
}

export interface PassSlackPost {
  /** Posts the pass's pictures for this pull request unless it was posted or one is in flight. Never throws, never waits. */
  announce(passId: PassId, url: string): void;
}

export interface SlackPicturePost extends PassSlackPost {
  /**
   * Posts a finished task's before and after pictures unless its newest after was posted or a post
   * for it is in flight. Never throws, never waits.
   */
  announceTask(taskId: TaskId): void;
  /** Tries again each task whose post was refused, one at a time; a project's run stops at its first failure. */
  retryTasks(): Promise<void>;
  /** Announces each task without a pass, done since `sinceMs`, whose newest after was not posted. */
  catchUp(sinceMs: number): void;
}

const postedSetting = (projectId: ProjectId): string => `slack-pictures-posted.${projectId}`;
const FOLD_PREFIX = 'pictures-to-slack:';
const foldKeyOf = (id: PassId | TaskId): string => `${FOLD_PREFIX}${id}`;

/** What was posted, by pass (its pull request's URL) or by task (its newest after picture's id): a repeat posts nothing. */
function marksOf(
  db: SlackPicturePostDeps['state']['db'],
  projectId: ProjectId,
): Record<string, Json> {
  const all = getAppSetting(db, postedSetting(projectId));
  return typeof all === 'object' && all !== null && !Array.isArray(all) ? all : {};
}

/** Slack's reason, in the builder's words. */
function reasonOf(error: unknown): string {
  if (error instanceof SlackError) {
    switch (error.code) {
      case SlackFailure.MissingScope:
        return 'the Slack app lacks a scope it needs (files:write, channels:read, groups:read or channels:join): add the scopes, reinstall the app, then Replace Token on the Slack card in Settings › Integrations';
      case SlackFailure.ChannelNotFound:
        return 'the channel is private and @10db is not in it, or it is gone: invite @10db to the channel, or pick another in Settings › Sharing';
      default:
        return `Slack answered "${error.code}"`;
    }
  }
  return error instanceof Error ? error.message : String(error);
}

/** A failure 10db's retries can't clear: Slack turned the token down, or the app lacks a scope or the channel. */
function retriesCannotFix(error: unknown): boolean {
  return (
    slackRefusedToken(error) ||
    (error instanceof SlackError &&
      (error.code === SlackFailure.MissingScope ||
        error.code === SlackFailure.ChannelNotFound ||
        error.code === SlackFailure.NotInChannel))
  );
}

/**
 * A failure that a retry may clear asks nothing: 10db tries again and Activity says why. One it can't
 * clear is the builder's to fix, since the pictures were promised to Slack.
 */
function whoSettles(error: unknown) {
  return retriesCannotFix(error)
    ? ({
        tier: CardTier.Ask,
        decision: decidedByBuilder(BuilderOwns.Promise),
        brief: askBrief(
          'Slack refused the post in a way retrying will not clear, so the pictures were not shared.',
          'Only you can fix the Slack token, scope or channel, since you promised the pictures to Slack.',
          'Stays here, and the pictures are not posted until it is fixed.',
        ),
      } as const)
    : ({ tier: CardTier.Status, decision: decidedByRule() } as const);
}

/**
 * What a task's mark holds once its skipped pictures were said for this run: a reopened task says its own. An
 * after's id replaces it when one is posted.
 */
const skippedMark = (task: TaskDto): string => `skipped:${task.workstreamId ?? ''}`;

/** Whether `mark` says this run's skipped pictures were said. One stored without its run covers any run. */
const skipSaid = (mark: Json | undefined, task: TaskDto): boolean =>
  mark === 'skipped' || mark === skippedMark(task);

/** The suffix of the mark that holds what a task's post last said while its app was not ready. */
const NOT_READY_MARK = ':not-ready';

/** How many times a post is built again because its task changed while it was on its way. */
const MAX_REBUILDS = 5;

/** The most left-out pictures a post names; the rest are counted. */
const MAX_NAMED_LEFT_OUT = 5;

/** The line naming the pictures that did not fit in the message, by what they are and their route. */
function leftOutLines(
  units: readonly {
    readonly route: string;
    readonly images: readonly SlackImage[];
    readonly steps: boolean;
  }[],
): string[] {
  const counts = new Map<string, number>();
  for (const { route, images, steps } of units) {
    const what = steps
      ? 'the steps'
      : images.length > 1
        ? 'the before and after'
        : (images[0]?.what ?? 'the after');
    const key = `${what} of ${routeCode(route)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const names = [...counts].map(([name, count]) =>
    count === 1 ? name : `${String(count)} × ${name}`,
  );
  if (names.length === 0) return [];
  const hidden = names.length - MAX_NAMED_LEFT_OUT;
  return [
    `Left out, a message carries ${String(MAX_SLACK_PICTURES)} pictures: ${names.slice(0, MAX_NAMED_LEFT_OUT).join(', ')}${hidden > 0 ? ` and ${String(hidden)} more` : ''}`,
  ];
}

/** Sharing or the evidence changed while a post waited. This is not a Slack failure. */
class PostCancelled extends Error {
  override readonly name: string = 'PostCancelled';
}

/** Only the task description or issue changed. Recheck the original destination before rebuilding. */
class TaskUpdated extends PostCancelled {
  override readonly name = 'TaskUpdated';
  readonly recheck: () => void;
  constructor(recheck: () => void) {
    super('The task changed again while its pictures were being shared');
    this.recheck = recheck;
  }
}

/** Joins a public channel the bot is not in; a private one it is not in can't be joined. Uploads the files. */
async function uploadToChannel(
  client: SlackClient,
  channelId: string,
  comment: string,
  files: readonly SlackUploadFile[],
  authorize: () => void,
): Promise<void> {
  const channel = (await client.listChannels()).find((c) => c.id === channelId);
  authorize();
  if (channel === undefined)
    throw new SlackError('conversations.list', SlackFailure.ChannelNotFound);
  if (!channel.isMember) {
    if (channel.isPrivate) throw new SlackError('conversations.join', SlackFailure.ChannelNotFound);
    await client.joinChannel(channel.id, authorize);
    authorize();
  }
  await client.uploadFiles({ channelId: channel.id, comment, files: [...files] }, authorize);
}

/** Uploads the files with the comment, or, with none to show, posts the comment alone. */
async function sendToChannel(
  client: SlackClient,
  channelId: string,
  comment: string,
  files: readonly SlackUploadFile[],
  authorize: () => void,
): Promise<void> {
  authorize();
  if (files.length > 0) {
    await uploadToChannel(client, channelId, comment, files, authorize);
    return;
  }
  await client.post(
    {
      channel: channelId,
      text: comment,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: comment, verbatim: true } }],
    },
    authorize,
  );
}

/** Count only the files that survived the read and were actually sent. */
function mediaCounts(files: readonly SlackUploadFile[]) {
  return {
    files: files.length,
    pngs: files.filter((f) => f.name.endsWith('.png')).length,
    gifs: files.filter((f) => f.name.endsWith('.gif')).length,
  };
}

export function createSlackPicturePost(deps: SlackPicturePostDeps): SlackPicturePost {
  /** Passes with a post under way: a sign-off during an upload never posts twice. */
  const posting = new Set<PassId>();
  /** Tasks with a post under way. */
  const postingTasks = new Set<TaskId>();
  const announcedWhilePosting = new Set<TaskId>();

  function permission(
    projectId: ProjectId,
    target: PictureChannel,
    eligible: () => boolean,
  ): () => void {
    return () => {
      const current = deps.channelOf(projectId);
      if (
        current?.teamId !== target.teamId ||
        current.channelId !== target.channelId ||
        current.enabledAt !== target.enabledAt ||
        deps.clientFor(target.teamId) === null ||
        !eligible()
      ) {
        throw new PostCancelled();
      }
    };
  }

  /**
   * The files of one message and the lines about what is not in it. Every route's comparisons take a place before
   * any GIF does, a before and after take two or none, and the files go in the plan's order.
   */
  async function readFiles(
    plan: readonly SlackRoute[],
  ): Promise<{ readonly files: SlackUploadFile[]; readonly lines: string[] }> {
    const units = plan
      .flatMap((r) => [
        ...r.stills.map((images) => ({ route: r.route, images, steps: false })),
        ...(r.steps === null ? [] : [{ route: r.route, images: [r.steps], steps: true }]),
      ])
      .map((unit, at) => ({ ...unit, at }));
    const sent: { at: number; files: SlackUploadFile[] }[] = [];
    const unread: string[] = [];
    const leftOut: typeof units = [];
    let room = MAX_SLACK_PICTURES;
    for (const unit of [...units].sort((a, b) => Number(a.steps) - Number(b.steps))) {
      if (unit.images.length > room) {
        leftOut.push(unit);
        continue;
      }
      const files: SlackUploadFile[] = [];
      const failed: SlackImage['what'][] = [];
      for (const image of unit.images) {
        try {
          files.push({
            name: image.name,
            title: image.title,
            altText: image.alt,
            bytes: await readFile(imagePath(deps.state.db, image)),
          });
        } catch {
          failed.push(image.what);
        }
      }
      // A picture gone from the store is said, so what is left never reads as the whole; half of a before and
      // after is not sent at all.
      if (failed.length > 0 && unit.images.length > 1) {
        unread.push(
          `Left out the before and after of ${routeCode(unit.route)}: ${failed.join(' and ')} could not be read`,
        );
        continue;
      }
      unread.push(...failed.map((what) => `Could not read ${what} of ${routeCode(unit.route)}`));
      room -= files.length;
      sent.push({ at: unit.at, files });
    }
    return {
      files: sent.sort((a, b) => a.at - b.at).flatMap((unit) => unit.files),
      lines: [...unread, ...leftOutLines(leftOut)],
    };
  }

  async function post(passId: PassId, url: string): Promise<void> {
    const pass = getPass(deps.state.db, passId);
    const project = getProject(deps.state.db, pass.projectId);
    const target = deps.channelOf(project.id);
    if (target === null) return;
    const client = deps.clientFor(target.teamId);
    if (client === null) return;
    const tasks = signedOffTasks(deps.state.db, passId);
    const pages = tasks.map((task) => pageScreensOf(deps.state.db, task));
    const afters = tasks.map((task) => newestAfterOf(task.id));
    const authorize = permission(project.id, target, () => {
      const current = signedOffTasks(deps.state.db, passId);
      return (
        current.length === tasks.length &&
        current.every(
          (task, i) =>
            task.id === tasks[i]?.id &&
            task.workstreamId === tasks[i].workstreamId &&
            newestAfterOf(task.id) === afters[i],
        )
      );
    });
    // A page whose after has no verdict yet posts nothing; the next push to the pull request tries again.
    if (pages.some((page) => page.pending)) return;
    const said = noteLines({ ...pictureNotes(pages), afterOnly: slackAfterOnly(pages) });
    const { files, lines } = await readFiles(slackPlan(pages));
    const notes = [...said, ...lines];
    if (files.length === 0 && notes.length === 0) return;
    const comment = passPostText({
      project: project.name,
      pass: pass.name,
      url,
      pages: tasks.map((task) => ({ title: task.title, link: postLinkOf(task) })),
      notes,
    });

    await sendToChannel(client, target.channelId, comment, files, authorize);

    deps.state.write((w) => {
      setAppSetting(w, postedSetting(project.id), {
        ...marksOf(deps.state.db, project.id),
        [passId]: url,
      });
    });
    const open = findOpenByFoldKey(deps.state.db, project.id, foldKeyOf(passId));
    if (open !== undefined) deps.inbox.withdraw(open.id);
    deps.logger.info(
      { passId, url, ...mediaCounts(files) },
      files.length ? 'pass pictures posted to Slack' : 'pass note posted to Slack without pictures',
    );
  }

  function fail(passId: PassId, error: unknown): void {
    const pass = getPass(deps.state.db, passId);
    deps.logger.warn(
      { passId, error: error instanceof Error ? error.message : String(error) },
      'pass pictures not posted to Slack',
    );
    raise(deps.inbox, pass.projectId, {
      ...whoSettles(error),
      urgency: Urgency.Low,
      closesWhen: { by: 'withdrawn', when: 'the post lands (slack-picture-post)' },
      title: "A pass's pictures did not reach Slack",
      detail: { batchId: pass.batchId },
      body: `The pull request is open and unaffected. Slack's reason: ${reasonOf(error)}. 10db tries again at the pass's next push to the pull request.`,
      foldKey: foldKeyOf(passId),
      refresh: true,
    });
  }

  /** What the post says of the task's run; a read that fails leaves the facts out rather than failing the post. */
  function factsOf(project: ProjectDto, task: TaskDto): TaskPostFacts {
    try {
      return taskPostFacts(deps.state.db, project, task);
    } catch (error) {
      deps.logger.warn(
        { taskId: task.id, error: error instanceof Error ? error.message : String(error) },
        'task facts not read for Slack',
      );
      return noFacts(task);
    }
  }

  /** The id of the task's newest after picture, settled or not; null when it has none. */
  const newestAfterOf = (taskId: TaskId): string | null =>
    listPairedScreenRows(deps.state.db, taskId).findLast((s) => s.kind === ScreenKind.After)?.id ??
    null;

  /**
   * Posts the task's pictures when its newest after is unmarked; answers that after's id once it is
   * posted, else null. `itemId` is the failure item a retry came from: it is withdrawn whenever the
   * task has nothing to post, even once the task is gone.
   */
  async function postTask(taskId: TaskId, itemId: InboxItemId | null): Promise<string | null> {
    const settle = (project: ProjectDto | null): null => {
      const open =
        project === null
          ? undefined
          : findOpenByFoldKey(deps.state.db, project.id, foldKeyOf(taskId));
      const id = open?.id ?? itemId;
      if (id !== null) deps.inbox.withdraw(id);
      return null;
    };
    let task;
    try {
      task = getTask(deps.state.db, taskId);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      settle(null);
      return null;
    }
    const project = getProject(deps.state.db, task.projectId);
    if (task.passId != null) return settle(project);
    const target = deps.channelOf(project.id);
    const client = target === null ? null : deps.clientFor(target.teamId);
    if (target === null || client === null) return settle(project);
    // Read once, before the upload: the mark is this after, whatever lands while the files go.
    const newestScreen = listPairedScreenRows(deps.state.db, taskId).findLast(
      (s) => s.kind === ScreenKind.After,
    );
    const newest = newestScreen?.id ?? null;
    const stillEligible = permission(project.id, target, () => {
      const current = getTask(deps.state.db, taskId);
      return (
        current.projectId === project.id &&
        current.passId == null &&
        current.status === TaskStatus.Done &&
        current.workstreamId === task.workstreamId &&
        newestAfterOf(taskId) === newest
      );
    });
    const authorize = (): void => {
      stillEligible();
      if (getTask(deps.state.db, taskId).updatedAt !== task.updatedAt)
        throw new TaskUpdated(stillEligible);
    };
    // Only what finished after sharing was turned on goes out; an unreadable or missing time posts nothing.
    const since = target.enabledAt === null ? Number.NaN : Date.parse(target.enabledAt);
    if (newestScreen === undefined) {
      // A finished task whose pictures were skipped says so once, with the reason, and no files.
      const reason = deps.skipped(taskId);
      if (
        reason === null ||
        task.status !== TaskStatus.Done ||
        !(Date.parse(task.updatedAt) >= since) ||
        skipSaid(marksOf(deps.state.db, project.id)[taskId], task)
      )
        return settle(project);
      // QA's word that nothing changed outranks why no picture could be taken.
      const unchanged = pageScreensOf(deps.state.db, task).answer === PageAnswer.Unchanged;
      const text = taskPostText(
        {
          project: project.name,
          title: task.title,
          why: task.why,
          facts: factsOf(project, task),
        },
        unchanged ? { notes: [NOTHING_CHANGED_TEXT] } : { skipped: reason },
      );
      await sendToChannel(client, target.channelId, text, [], authorize);
      deps.state.write((w) => {
        setAppSetting(w, postedSetting(project.id), {
          ...marksOf(deps.state.db, project.id),
          [taskId]: skippedMark(task),
        });
      });
      settle(project);
      deps.logger.info({ taskId, ...mediaCounts([]) }, 'task pictures skipped, said in Slack');
      return skippedMark(task);
    }
    if (
      task.status !== TaskStatus.Done ||
      !Number.isFinite(since) ||
      !(Date.parse(newestScreen.createdAt) >= since) ||
      !(Date.parse(task.updatedAt) >= since) ||
      marksOf(deps.state.db, project.id)[taskId] === newest
    )
      return settle(project);
    const pages = [pageScreensOf(deps.state.db, task)];
    // The verdict is made when the after capture ends, and that capture announces the task: wait for it.
    if (pages.some((page) => page.pending)) return settle(project);
    const { files, lines } = await readFiles(slackPlan(pages, showsAChange));
    const notes = [...slackNoteLines(pages), ...lines];
    const posted = (notReady: string | null): void => {
      deps.state.write((w) => {
        setAppSetting(w, postedSetting(project.id), {
          ...marksOf(deps.state.db, project.id),
          [taskId]: newest,
          ...(notReady === null ? {} : { [`${taskId}${NOT_READY_MARK}`]: notReady }),
        });
      });
      settle(project);
    };
    // While its app is not ready a task's after is taken again and again, each a new after and so a new mark: a
    // try that shows and says what the last post did is not posted.
    const saying = appNotReadyIn(pages)
      ? createHash('sha256')
          .update(JSON.stringify([task.workstreamId, notes, files.map((f) => f.name)]))
          .digest('hex')
      : null;
    if (
      saying !== null &&
      marksOf(deps.state.db, project.id)[`${taskId}${NOT_READY_MARK}`] === saying
    ) {
      stillEligible();
      posted(saying);
      deps.logger.info({ taskId, after: newest }, 'task pictures say nothing new for Slack');
      return newest;
    }
    // A task with nothing to show says so in words; one with nothing to say either posts nothing.
    if (files.length === 0 && notes.length === 0) return settle(project);
    const comment = taskPostText(
      {
        project: project.name,
        title: task.title,
        why: task.why,
        facts: factsOf(project, task),
      },
      { notes },
    );

    await sendToChannel(client, target.channelId, comment, files, authorize);

    posted(saying);
    deps.logger.info(
      { taskId, after: newest, ...mediaCounts(files) },
      files.length ? 'task pictures posted to Slack' : 'task note posted to Slack without pictures',
    );
    return newest;
  }

  /** What a retry timer writes is a repeat: it raises the item again only when Slack's reason changed. */
  function failTask(taskId: TaskId, error: unknown, repeat: boolean): void {
    const task = getTask(deps.state.db, taskId);
    deps.logger.warn(
      { taskId, error: error instanceof Error ? error.message : String(error) },
      'task pictures not posted to Slack',
    );
    const body = `The task is done and unaffected. Slack's reason: ${reasonOf(error)}. 10db tries again when Settings › Sharing is saved, at start-up, and every 15 minutes while this item is open.`;
    const foldKey = foldKeyOf(taskId);
    const open = findOpenByFoldKey(deps.state.db, task.projectId, foldKey);
    raise(deps.inbox, task.projectId, {
      ...whoSettles(error),
      urgency: Urgency.Low,
      closesWhen: { by: 'withdrawn', when: 'the post lands (slack-picture-post)' },
      title: "A task's pictures did not reach Slack",
      detail: { taskIds: [taskId] },
      body,
      foldKey,
      ...(repeat && open?.body === storedBody(body) ? {} : { refresh: true }),
    });
  }

  const Attempt = { Posted: 'posted', Nothing: 'nothing', Busy: 'busy', Failed: 'failed' } as const;
  type Attempt = (typeof Attempt)[keyof typeof Attempt];

  async function attemptTask(
    taskId: TaskId,
    itemId: InboxItemId | null,
    repeat: boolean,
  ): Promise<Attempt> {
    if (postingTasks.has(taskId)) {
      announcedWhilePosting.add(taskId);
      return Attempt.Busy;
    }
    postingTasks.add(taskId);
    let marked: string | null = null;
    let outcome: Attempt = Attempt.Nothing;
    try {
      for (let rebuilt = 0; ; rebuilt += 1) {
        try {
          marked = await postTask(taskId, itemId);
          break;
        } catch (error) {
          if (!(error instanceof TaskUpdated) || rebuilt === MAX_REBUILDS) throw error;
          error.recheck();
        }
      }
      if (marked !== null) outcome = Attempt.Posted;
    } catch (error) {
      if (!(error instanceof PostCancelled) || error instanceof TaskUpdated) {
        outcome = Attempt.Failed;
        try {
          failTask(taskId, error, repeat);
        } catch (inner) {
          deps.logger.warn({ taskId, error: String(inner) }, 'pictures failure not recorded');
        }
      }
    } finally {
      postingTasks.delete(taskId);
    }
    // A second after taken during the upload is announced once more.
    const announced = announcedWhilePosting.delete(taskId);
    if (marked !== null || (announced && outcome !== Attempt.Failed)) {
      try {
        const newest = newestAfterOf(taskId);
        if (newest !== null && newest !== marked) void attemptTask(taskId, null, false);
      } catch (error) {
        deps.logger.warn({ taskId, error: String(error) }, 'task pictures not rechecked for Slack');
      }
    }
    return outcome;
  }

  /** The retry run under way, if any. */
  let retrying: Promise<void> | null = null;

  async function runRetries(): Promise<void> {
    let items;
    try {
      items = listOpenByFoldKeyPrefix(deps.state.db, `${FOLD_PREFIX}tsk`);
    } catch (error) {
      deps.logger.warn({ error: String(error) }, 'task pictures retries not listed');
      return;
    }
    const stopped = new Set<ProjectId>();
    for (const item of items) {
      if (stopped.has(item.projectId)) continue;
      const taskId = TaskId.safeParse(item.foldKey.slice(FOLD_PREFIX.length));
      if (!taskId.success) continue;
      if ((await attemptTask(taskId.data, item.id, true)) === Attempt.Failed)
        stopped.add(item.projectId);
    }
  }

  return {
    announce(passId, url) {
      if (posting.has(passId)) return;
      // Reading the pass and its marks can throw too; the pull request is open either way, so it never fails.
      try {
        if (marksOf(deps.state.db, getPass(deps.state.db, passId).projectId)[passId] === url)
          return;
      } catch (error) {
        deps.logger.warn({ passId, error: String(error) }, 'pass pictures not checked for Slack');
        return;
      }
      posting.add(passId);
      void post(passId, url)
        .catch((error: unknown) => {
          try {
            if (!(error instanceof PostCancelled)) fail(passId, error);
          } catch (inner) {
            deps.logger.warn({ passId, error: String(inner) }, 'pictures failure not recorded');
          }
        })
        .finally(() => {
          posting.delete(passId);
        });
    },

    announceTask(taskId) {
      void attemptTask(taskId, null, false);
    },

    retryTasks() {
      // A tick or a save during a run waits for that run.
      retrying ??= runRetries().finally(() => {
        retrying = null;
      });
      return retrying;
    },

    catchUp(sinceMs) {
      void (async () => {
        try {
          // Tasks with an open failure item belong to `retryTasks`.
          const held = new Set(
            listOpenByFoldKeyPrefix(deps.state.db, `${FOLD_PREFIX}tsk`).map((i) => i.foldKey),
          );
          for (const project of listProjects(deps.state.db))
            for (const task of listTasks(deps.state.db, project.id)) {
              const newest = newestAfterOf(task.id);
              if (
                task.status === TaskStatus.Done &&
                task.passId == null &&
                Date.parse(task.updatedAt) >= sinceMs &&
                newest !== null &&
                marksOf(deps.state.db, project.id)[task.id] !== newest &&
                !held.has(foldKeyOf(task.id))
              )
                await attemptTask(task.id, null, false);
            }
        } catch (error) {
          deps.logger.warn({ error: String(error) }, 'task pictures not caught up for Slack');
        }
      })();
    },
  };
}
