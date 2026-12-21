import {
  cardType,
  CardType,
  isCardType,
  AreaRole,
  BuilderOwns,
  CARD_DECIDER,
  CARD_OPENS,
  CARD_OWNS,
  clipText,
  CardDecider,
  DecisionRule,
  Delivery,
  InboxKind,
  InboxState,
  isBuilderCard,
  ProjectId,
  SAVE_DEV_LOGIN_TOOL,
  SIGN_IN_CANNOT,
  SIGN_IN_OFFER,
  SIGN_IN_SETUP_TASK,
  SignInSetupChoice,
  TaskId,
  TaskStatus,
  Urgency,
  WorkspaceMode,
  WorkstreamState,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
  type TaskInput,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getProject,
  getTask,
  insertTask,
  listInbox,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { flagCard, resolveCard, type FlagInput, type InboxService } from './service';
import { CardTier, decidedByBuilder, decidedByRule } from './card-tier';
import { fitSentence, fitTitle, nameIn } from './card-words';
import { postNotice } from './notice';

const RESOLVED = 'The dev login signed the picture browser in';

/** The fold key of a project's card for a failed picture sign-in; one per project. */
export function pictureSignInFoldKey(projectId: ProjectId): string {
  return `picture-sign-in:${projectId}`;
}

/** What a failed sign-in leaves on the card: the words, and what the command printed, masked. */
export interface PictureSignInFailure {
  readonly projectId: ProjectId;
  /** The failure in the health line's sentence. */
  readonly problem: string;
  readonly exitCode: number | null;
  readonly output: string;
  /** What 10db says of its own repair of this failure; absent keeps the card's last line. */
  readonly repairLine?: string | null;
  /**
   * Why 10db could not start the repair it tried; absent keeps the card's last reason while the address, the
   * command and the failure it was said of still stand.
   */
  readonly refused?: string;
  /** Which failure this is, equal for the same fault; absent where the caller has counted none. */
  readonly fingerprint?: string;
}

interface CardDeps {
  readonly state: StateStore;
  readonly inbox: InboxService;
}

const OPEN_APP_PREVIEW: Record<string, Json> = {
  [CARD_OPENS]: { to: 'settings', section: 'pages-and-pictures', label: 'Open App Preview' },
};

const SIGN_IN_CONTRACT =
  'The dev login command must work by itself every time: create its fictional user if it is missing, run only against the dev database, be safe to repeat, and print one sign-in address.';

/** The task the open card says is setting the project's sign-in up, while that task is still open. */
export function signInSetupTaskOf(db: DbReader, projectId: ProjectId): TaskId | null {
  const card = findOpenByFoldKey(db, projectId, pictureSignInFoldKey(projectId));
  // The detail is the card's own JSON, read back from the database: a boundary, so parse it.
  const named = TaskId.safeParse(card?.detail?.[SIGN_IN_SETUP_TASK]);
  if (!named.success) return null;
  return getTask(db, named.data).status === TaskStatus.Open ? named.data : null;
}

/** The area the setup task names: the catch-all, else the first that is no page, else the first; null with none. */
function setupArea(project: Pick<ProjectDto, 'areas'>): string | null {
  const area =
    project.areas.find((a) => a.catchAll === true) ??
    project.areas.find((a) => a.role !== AreaRole.Page) ??
    project.areas[0];
  return area?.name ?? null;
}

/** What a setup task that found no dev login can work left on the card, and the address and command it held for. */
const CannotWords = z.object({
  found: z.string(),
  decide: z.string(),
  appUrl: z.string().nullable(),
  devLoginCommand: z.string().nullable(),
});
type CannotWords = z.infer<typeof CannotWords>;

/**
 * What the project's open card says a setup task found, while the address and command it was found
 * for still stand: a later failure of the same sign-in keeps the words, and a change by the builder
 * starts afresh.
 */
function standingCannotWords(db: DbReader, project: ProjectDto): CannotWords | null {
  const card = findOpenByFoldKey(db, project.id, pictureSignInFoldKey(project.id));
  // The detail is the card's own JSON, read back from the database: a boundary, so parse it.
  const words = CannotWords.safeParse(card?.detail?.[SIGN_IN_CANNOT]);
  if (!words.success) return null;
  const same =
    words.data.appUrl === project.appUrl && words.data.devLoginCommand === project.devLoginCommand;
  return same ? words.data : null;
}

/** A refused repair start on the card: its reason, and what it was said of. */
const Refusal = z.object({
  reason: z.string(),
  appUrl: z.string().nullable(),
  devLoginCommand: z.string().nullable(),
  fingerprint: z.string().nullable(),
});
type Refusal = z.infer<typeof Refusal>;

/** The refusal this failure's card carries: the one just made, else the standing one while it still holds. */
function refusalFor(
  failure: PictureSignInFailure,
  project: ProjectDto,
  standing: unknown,
): Refusal | null {
  const about = { appUrl: project.appUrl, devLoginCommand: project.devLoginCommand };
  if (failure.refused !== undefined)
    return { ...about, reason: failure.refused, fingerprint: failure.fingerprint ?? null };
  // The detail is the card's own JSON, read back from the database: a boundary, so parse it.
  const kept = Refusal.safeParse(standing);
  if (!kept.success) return null;
  const holds =
    kept.data.appUrl === about.appUrl &&
    kept.data.devLoginCommand === about.devLoginCommand &&
    (failure.fingerprint === undefined || failure.fingerprint === kept.data.fingerprint);
  return holds ? kept.data : null;
}

function cannotLines(words: Pick<CannotWords, 'found' | 'decide'>): string[] {
  return [`What it found: ${words.found}`, `What you need to decide: ${words.decide}`];
}

/** The task Set Up Sign-In makes; null when the project has no area for it to name. */
export function signInSetupTask(project: Pick<ProjectDto, 'name' | 'areas'>): TaskInput | null {
  const area = setupArea(project);
  if (area === null) return null;
  return {
    title: `10db's pictures can sign in to ${project.name}`,
    description: [
      "10db takes pictures of this project's app signed in, and signs its browser in with a dev login: a command that prints an address which signs a browser in. Fix it in the repository: a `dev-login` target in the Makefile, or a `dev-login` script in package.json where the project has no Makefile. Change the one that is there; add it only when neither is.",
      "10db runs it with these variables set: TENDB_APP_URL, the app's address; PORT, the port that app listens on; TENDB_PLACE, folder or copy (branch on it); and, in a copy only, TENDB_COPY_ID, the id of that copy, for names; in the builder's own folder TENDB_COPY_ID is unset. The command must sign in at $TENDB_APP_URL, and where the project gives each copy its own database (TENDB_PLACE is copy), use that copy's.",
      "Read the repository's auth, its user model and its seed or fixture code to find how a session is made. The command must create its fictional user (an address on example.test) when it is missing, refuse to run against any database but a local dev one (a non-local database host or a production environment stops it), be safe to run again and again, and print one sign-in URL or path on the app at $TENDB_APP_URL as its last line.",
      "Never use a real person's account, email, password or token, in the command, the repository or your handoff.",
      `Commit the target or script, then call ${SAVE_DEV_LOGIN_TOOL} with the command that runs it (\`make dev-login\`, or the package manager's \`run dev-login\`). Where the project's app runs in copies, 10db proves it in a throwaway copy cut at this task's last commit: it starts the app there, runs the command, signs its picture browser in and tears the copy down. Otherwise it runs it at the app in the project's folder. It saves the command only if the browser signed in, and otherwise tells you what went wrong. Fix it, commit, and call again until it is saved. If no command can work as the project stands (the app has no way to make a session without a real person), call ${SAVE_DEV_LOGIN_TOOL} with \`cannot\`, saying what you found and what the builder must decide.`,
    ].join('\n\n'),
    acceptanceCriteria: [
      `${SAVE_DEV_LOGIN_TOOL} saved the dev login command, or was called with cannot saying what was found and what the builder must decide`,
      'The dev login is a dev-login target or script committed in the repository, and reads TENDB_APP_URL, TENDB_PLACE and TENDB_COPY_ID',
      'The command creates its fictional user when it is missing and touches only the local dev database',
      'The command is safe to repeat and prints one sign-in address on the app',
      "No real person's credentials are in the command, the repository or the handoff",
    ],
    areas: [area],
    workspaceMode: WorkspaceMode.Shared,
  };
}

/** Set Up Sign-In and Not Now, when the project has an area for the setup task to name. */
function offerOptions(project: ProjectDto): Pick<FlagParts, 'options' | 'recommendation'> {
  if (signInSetupTask(project) === null) return {};
  const options: InboxOption[] = [
    {
      label: SignInSetupChoice.SetUp,
      description:
        "Starts a task that reads the project's sign-in code and fixes its dev-login target or script. 10db saves it only once it signs the picture browser in, and commits that change to the project's repository.",
    },
    {
      label: SignInSetupChoice.NotNow,
      description:
        'Leaves it as it is. You can set the dev login yourself in Settings › App Preview.',
    },
  ];
  return { options, recommendation: SignInSetupChoice.SetUp };
}

interface FlagParts {
  readonly options?: readonly InboxOption[];
  readonly recommendation?: string | null;
}

/**
 * The one card for a project whose picture sign-in failed: no picture of its pages is taken, and
 * none reaches Slack or Linear, until the dev login works. A status card that a check or a sign-in
 * that works closes, so a repeat of the failure only refreshes the card's words. It offers to set the
 * sign-in up, and is left as it is while a task does. What a setup task found when no dev login
 * could work stays on it, until the builder changes the address or the command.
 */
export function raisePictureSignInCard(deps: CardDeps, failure: PictureSignInFailure): void {
  if (signInSetupTaskOf(deps.state.db, failure.projectId) !== null) return;
  const project = getProject(deps.state.db, failure.projectId);
  const printed = failure.output === '' ? [] : ['What it printed (masked):', failure.output];
  const offer = offerOptions(project);
  const cannot = standingCannotWords(deps.state.db, project);
  const setupFound =
    cannot === null
      ? []
      : ['10db tried to set the sign-in up and could not.', ...cannotLines(cannot)];
  const standing = findOpenByFoldKey(
    deps.state.db,
    failure.projectId,
    pictureSignInFoldKey(failure.projectId),
  )?.detail;
  // A line the card already carries stays until a newer one replaces it.
  const repairLine =
    failure.repairLine === undefined
      ? z.string().nullable().catch(null).parse(standing?.[SIGN_IN_REPAIR_LINE])
      : failure.repairLine;
  const refused = refusalFor(failure, project, standing?.[SIGN_IN_REPAIR_REFUSED]);
  // A setup task that ended leaves its last try on the card; a later failed check keeps it.
  const lastTry = SignInSetupTry.safeParse(
    findOpenByFoldKey(deps.state.db, failure.projectId, pictureSignInFoldKey(failure.projectId))
      ?.detail?.[SIGN_IN_LAST_TRY],
  );
  deps.inbox.flag({
    projectId: failure.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs the picture browser in (picture-sign-in)",
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(
      `${nameIn(project.name)}'s pictures can't sign in${offer.options === undefined ? '' : '. Set it up?'}`,
    ),
    brief: {
      happened:
        "10db can't sign in to the app, so it takes no pictures of pages behind the sign-in.",
      yours:
        'The dev login is a command that signs a fictional user in to your app, and what it may touch is yours to decide.',
      did: ['Ran the dev login command, and it did not sign the picture browser in.'],
      ifLeft:
        'No picture of signed-in pages is taken, and none reaches Slack or Linear, until the dev login works.',
    },
    body: [
      failure.problem,
      ...setupFound,
      ...(lastTry.success ? tryLines(lastTry.data) : []),
      ...(refused === null
        ? []
        : [`10db tried to repair it and could not start the task: ${refused.reason}`]),
      `No picture of its pages is taken while this lasts, so none reaches Slack or Linear. ${SIGN_IN_CONTRACT}`,
      'Fix the command in Settings › App Preview, or let 10db set it up. 10db checks it again when it changes, when the daemon starts and once a day, and every hour while it fails. This card closes itself when it signs in.',
      ...(repairLine === null ? [] : [repairLine]),
      ...printed,
    ].join('\n'),
    detail: {
      ...OPEN_APP_PREVIEW,
      [SIGN_IN_OFFER]: failure.projectId,
      ...(cannot === null ? {} : { [SIGN_IN_CANNOT]: cannot }),
      ...(lastTry.success ? { [SIGN_IN_LAST_TRY]: lastTry.data } : {}),
      ...(repairLine === null ? {} : { [SIGN_IN_REPAIR_LINE]: repairLine }),
      ...(refused === null ? {} : { [SIGN_IN_REPAIR_REFUSED]: refused }),
      ...(failure.exitCode === null ? {} : { exitCode: failure.exitCode }),
    },
    ...offer,
    refresh: true,
    foldKey: pictureSignInFoldKey(failure.projectId),
  });
}

/** The card for a project with an app address and no dev login: its signed-in pages can't be pictured, and 10db offers to set one up. */
export function raiseNoSignInOffer(deps: CardDeps, projectId: ProjectId): void {
  if (signInSetupTaskOf(deps.state.db, projectId) !== null) return;
  const project = getProject(deps.state.db, projectId);
  const offer = offerOptions(project);
  deps.inbox.flag({
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs the picture browser in (picture-sign-in)",
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(
      `${nameIn(project.name)}'s pictures have no sign-in${offer.options === undefined ? '' : '. Set one up?'}`,
    ),
    brief: {
      happened:
        'The project has an app address but no dev login, so only pages anyone can see get pictures.',
      yours:
        'The dev login is a command that signs a fictional user in to your app, and what it may touch is yours to decide.',
      did: ['Looked for a dev login command and found none.'],
      ifLeft: 'Pictures keep to the pages anyone can see until a dev login is set.',
    },
    body: [
      'The project has an app address but no dev login, so 10db can picture only the pages anyone can see without signing in.',
      SIGN_IN_CONTRACT,
      'Set one in Settings › App Preview, or let 10db set it up.',
    ].join('\n'),
    detail: { ...OPEN_APP_PREVIEW, [SIGN_IN_OFFER]: projectId },
    ...offer,
    refresh: true,
    foldKey: pictureSignInFoldKey(projectId),
  });
}

const OfferDetail = z.object({ [SIGN_IN_OFFER]: ProjectId });

/**
 * Set Up Sign-In, inside the answer's write: the setup task, and the card that says it is setting the
 * sign-in up, which names it. Answers the task to start once the write commits; null for any other answer.
 */
export function applySignInSetupChoice(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): TaskId | null {
  if (item.kind !== InboxKind.Flag || answer.choice !== SignInSetupChoice.SetUp) return null;
  // The detail is the item's own JSON, written when it was raised.
  const detail = OfferDetail.safeParse(item.detail);
  if (!detail.success) return null;
  const projectId = detail.data[SIGN_IN_OFFER];
  // A task already setting it up (a click on a stale card, or a repair 10db started) is not made twice.
  if (signInSetupTaskOf(ctx.tx, projectId) !== null) return null;
  const project = getProject(ctx.tx, projectId);
  const input = signInSetupTask(project);
  if (input === null) return null;
  const task = insertTask(ctx, projectId, input);
  flagCard(ctx, settingUpCard(project, task.id, task.title, null, []));
  return task.id;
}

/**
 * Not Now on the sign-in card: the project and the dev login command text the answer was for, which holds off
 * 10db's own repair until the command changes. Null for any other answer, or a project with no command.
 */
export function signInNotNowFor(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): { readonly projectId: ProjectId; readonly command: string } | null {
  if (item.kind !== InboxKind.Flag || answer.choice !== SignInSetupChoice.NotNow) return null;
  // The detail is the item's own JSON, written when it was raised.
  const detail = OfferDetail.safeParse(item.detail);
  if (!detail.success) return null;
  const projectId = detail.data[SIGN_IN_OFFER];
  const { devLoginCommand } = getProject(ctx.tx, projectId);
  return devLoginCommand === null ? null : { projectId, command: devLoginCommand };
}

/**
 * The same sign-in failure repeated, so 10db starts the setup task on its own, inside the check's write: the
 * task, the setting-up card that says why, and a notice with Undo and Ask Me Next Time. Answers the task to
 * start once the write commits; null when a setup task is already open or the project has no area to name.
 */
export function startSignInRepair(
  ctx: WriteContext,
  projectId: ProjectId,
  /** The failure in the health line's sentence. */
  problem: string,
): TaskId | null {
  if (signInSetupTaskOf(ctx.tx, projectId) !== null) return null;
  const project = getProject(ctx.tx, projectId);
  const input = signInSetupTask(project);
  if (input === null) return null;
  const task = insertTask(ctx, projectId, input);
  // The failure's ask is moot while 10db repairs it, and a status would not replace it.
  const failed = findOpenByFoldKey(ctx.tx, projectId, pictureSignInFoldKey(projectId));
  if (failed !== undefined && isBuilderCard(failed))
    resolveCard(ctx, failed.id, '10db started a task to repair the sign-in');
  const where =
    project.delivery === Delivery.PullRequest
      ? 'on a branch, through the checks, like any other task'
      : 'in your folder, committing there, as 10db does for other fixes it starts itself';
  flagCard(
    ctx,
    settingUpCard(project, task.id, task.title, null, [
      // The failure's own words: what the card said when the task started.
      `10db started it because the same failure repeated. ${problem}`,
      `The task works ${where}.`,
    ]),
  );
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId,
    taskId: task.id,
    key: `sign-in-repair:${task.id}`,
    tone: 'info',
    line: `10db started a task to repair ${project.name}'s picture sign-in`,
    body: [
      `The dev login failed the same way on two checks. ${problem}`,
      `The task fixes the dev login ${where}, and 10db saves the fix only once it signs the picture browser in.`,
    ].join('\n'),
    decision: {
      by: CardDecider.Rule,
      rule: DecisionRule.SignInRepair,
      confidence: null,
      undo: {
        state: 'undoable',
        action: { kind: 'cancel_sign_in_repair', projectId, taskId: task.id },
      },
    },
  });
  return task.id;
}

/** The `detail` key of the setup card's last failed try. */
const SIGN_IN_LAST_TRY = 'signInLastTry';

/** The `detail` keys of the failed card's line about the repair and of a refused start's reason. */
const SIGN_IN_REPAIR_LINE = 'signInRepairLine';
const SIGN_IN_REPAIR_REFUSED = 'signInRepairRefused';

/** The `detail` key of why 10db started the setup task itself, kept so a rewrite of the card says it again. */
const SIGN_IN_REPAIR_WHY = 'signInRepairWhy';

/** What the open setting-up card says of why 10db started its task by itself; none for a task the builder started. */
function repairWhy(db: DbReader, projectId: ProjectId): string[] {
  const card = findOpenByFoldKey(db, projectId, pictureSignInFoldKey(projectId));
  // The detail is the card's own JSON, read back from the database: a boundary, so parse it.
  const why = z.array(z.string()).safeParse(card?.detail?.[SIGN_IN_REPAIR_WHY]);
  return why.success ? why.data : [];
}

/** A try of the setup task's command that did not sign in: the step it stopped at, in masked words. */
const SignInSetupTry = z.object({
  step: z.string(),
  problem: z.string(),
  output: z.string(),
});
export type SignInSetupTry = z.infer<typeof SignInSetupTry>;

function tryLines(attempt: SignInSetupTry): string[] {
  return [
    `Its last try stopped at the ${attempt.step} step: ${attempt.problem}`,
    ...(attempt.output === '' ? [] : ['What it printed (masked):', attempt.output]),
  ];
}

const SETTING_UP_BODY = (title: string): string =>
  `The task "${title}" is fixing the dev login in the repository. 10db saves it only once it signs the picture browser in, and this card closes then.`;

/** The setup status of a project while `taskId` sets its sign-in up: 10db is on it, so it asks nothing. */
function settingUpCard(
  project: ProjectDto,
  taskId: TaskId,
  title: string,
  attempt: SignInSetupTry | null,
  why: readonly string[],
): FlagInput {
  return {
    projectId: project.id,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs the picture browser in (picture-sign-in)",
    },
    decision: decidedByRule(),
    title: fitTitle(`10db is setting up ${nameIn(project.name)}'s picture sign-in`),
    body: [SETTING_UP_BODY(title), ...why, ...(attempt === null ? [] : tryLines(attempt))].join(
      '\n',
    ),
    detail: {
      ...cardType(CardType.SigningInSetup),
      ...OPEN_APP_PREVIEW,
      [SIGN_IN_SETUP_TASK]: taskId,
      ...(why.length === 0 ? {} : { [SIGN_IN_REPAIR_WHY]: [...why] }),
      ...(attempt === null ? {} : { [SIGN_IN_LAST_TRY]: attempt }),
    },
    // The failed card is open when a repair starts: without a refresh the open card would stay as it is.
    refresh: true,
    foldKey: pictureSignInFoldKey(project.id),
  };
}

/**
 * Turns, once at start, each open setting-up card of an earlier daemon into the status it is now, in place:
 * the same row, so the card still names the task that is setting the sign-in up. Returns how many it turned.
 */
export function turnSettingUpCardsToStatus(state: StateStore): number {
  return state.write((ctx) => {
    let turned = 0;
    for (const item of listInbox(ctx.tx, { states: [InboxState.Open] })) {
      if (item.kind !== InboxKind.Flag || !isCardType(item, CardType.SigningInSetup)) continue;
      if (item.detail?.[SIGN_IN_SETUP_TASK] === undefined || !isBuilderCard(item)) continue;
      const rest = Object.fromEntries(
        Object.entries(item.detail).filter(([key]) => key !== CARD_OWNS),
      );
      updateInboxItem(ctx, item.id, {
        tier: 'status',
        decider: CardDecider.Rule,
        options: [],
        detail: { ...rest, [CARD_DECIDER]: CardDecider.Rule },
      });
      turned += 1;
    }
    return turned;
  });
}

/** Keeps the setup task's last failed try on its card, masked, for the card that says why it ended. */
export function noteSignInSetupTry(
  deps: CardDeps,
  projectId: ProjectId,
  attempt: SignInSetupTry,
): void {
  const taskId = signInSetupTaskOf(deps.state.db, projectId);
  if (taskId === null) return;
  const project = getProject(deps.state.db, projectId);
  const task = getTask(deps.state.db, taskId);
  deps.inbox.flag(
    settingUpCard(project, taskId, task.title, attempt, repairWhy(deps.state.db, projectId)),
  );
}

const ENDED_AS: Record<string, string> = {
  [WorkstreamState.Done]: 'finished',
  [WorkstreamState.Failed]: 'failed',
  [WorkstreamState.Cancelled]: 'was cancelled',
};

/**
 * A run of the setup task ended while the card still says it is setting the sign-in up: neither a
 * saved dev login nor `cannot` closed it. The card says exactly what failed, from its last try, and
 * offers the setup again.
 */
export function settleEndedSignInSetup(
  deps: CardDeps & { readonly recheck?: (projectId: ProjectId) => void },
  taskId: TaskId,
  ended: WorkstreamState,
): void {
  const task = getTask(deps.state.db, taskId);
  const card = findOpenByFoldKey(
    deps.state.db,
    task.projectId,
    pictureSignInFoldKey(task.projectId),
  );
  if (card?.detail?.[SIGN_IN_SETUP_TASK] !== taskId) return;
  // The detail is the card's own JSON, read back from the database: a boundary, so parse it.
  const attempt = SignInSetupTry.safeParse(card.detail[SIGN_IN_LAST_TRY]);
  const project = getProject(deps.state.db, task.projectId);
  const offered = offerOptions(project).options !== undefined;
  deps.inbox.flag({
    projectId: project.id,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs the picture browser in (picture-sign-in)",
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(
      `Setting up ${nameIn(project.name)}'s sign-in did not work${offered ? '. Try again?' : ''}`,
    ),
    brief: {
      happened: fitSentence(
        `The task setting up the picture sign-in ${ENDED_AS[ended] ?? 'ended'} without a dev login that signed in.`,
      ),
      yours:
        'How the app makes a session for a fictional user is your project to decide: you can fix the dev login yourself or let 10db try again.',
      did: attempt.success
        ? [clipText(`Tried the command; it stopped at the ${attempt.data.step} step.`, 200)]
        : ['Waited for the task to hand over a command; it never did.'],
      ifLeft: 'Pictures of its signed-in pages are not taken until a dev login works.',
    },
    body: [
      `The task "${task.title}" ${ENDED_AS[ended] ?? 'ended'} without a dev login 10db could prove, so nothing was saved.`,
      ...(attempt.success ? tryLines(attempt.data) : ['It never handed 10db a command to try.']),
      `No picture of its signed-in pages is taken while this lasts. ${SIGN_IN_CONTRACT}`,
      'Fix the command in Settings › App Preview, or let 10db try again.',
    ].join('\n'),
    detail: {
      ...OPEN_APP_PREVIEW,
      [SIGN_IN_OFFER]: project.id,
      ...(attempt.success ? { [SIGN_IN_LAST_TRY]: attempt.data } : {}),
    },
    ...offerOptions(project),
    refresh: true,
    foldKey: pictureSignInFoldKey(project.id),
  });
  // A task that finished may have fixed what the command runs without changing its text.
  if (ended === WorkstreamState.Done) deps.recheck?.(project.id);
}

/** The fold key of a project's card for a dev login proven only at the builder's own app. */
function unprovenFoldKey(projectId: ProjectId): string {
  return `picture-sign-in-unproven:${projectId}`;
}

/**
 * The setup task saved a dev login proven at the builder's folder's app only: the card says it is
 * not proven in a copy, and why. A later proof in a copy withdraws it.
 */
export function unprovenSignInCard(deps: CardDeps, projectId: ProjectId, why: string): void {
  const project = getProject(deps.state.db, projectId);
  deps.inbox.flag({
    projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Low,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs in in a copy (clearUnprovenSignInCard)",
    },
    decision: decidedByRule(),
    title: fitTitle(`${nameIn(project.name)}'s sign-in isn't proven in a copy yet`),
    body: [
      "10db saved the dev login: it signed the picture browser in at your folder's app.",
      `It is not proven in a copy of the project, because ${why}.`,
      'Pictures of a pass are taken in its own copy, so they may still fail to sign in. Test in a Copy in Settings › App Preview proves it.',
    ].join('\n'),
    detail: { ...OPEN_APP_PREVIEW },
    refresh: true,
    foldKey: unprovenFoldKey(projectId),
  });
}

/** Closes the card saying the project's dev login is not proven in a copy, if one is open. */
export function clearUnprovenSignInCard(deps: CardDeps, projectId: ProjectId): void {
  const card = findOpenByFoldKey(deps.state.db, projectId, unprovenFoldKey(projectId));
  if (card !== undefined) deps.inbox.resolve(card.id, 'The dev login signed in in a copy');
}

/**
 * The setup task found no dev login can work: the one card says what it found and what the builder
 * must decide. `found` and `decide` come masked. The words are kept in the card's detail, so a later
 * failed sign-in that rewrites the card keeps them.
 */
export function cannotSignInCard(
  deps: CardDeps,
  projectId: ProjectId,
  words: { readonly found: string; readonly decide: string },
): void {
  const project = getProject(deps.state.db, projectId);
  deps.inbox.flag({
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: "the project's dev login signs the picture browser in (picture-sign-in)",
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`10db can't sign in to ${nameIn(project.name)}'s app for pictures`),
    brief: {
      happened: 'The setup task found no dev login can work as the project stands.',
      yours:
        'What the dev login would have to do is yours to decide; the card says what it found and what to decide.',
      did: ['Had a task read the app’s sign-in code and try to make a dev login.'],
      ifLeft: 'Pictures keep to the pages anyone can see until a dev login works.',
    },
    body: [
      ...cannotLines(words),
      'Until a dev login works, 10db pictures only the pages anyone can see without signing in. Later, 10db will let you sign in once in a window it opens and keep that sign-in until it expires; that is not built yet.',
    ].join('\n'),
    detail: {
      ...OPEN_APP_PREVIEW,
      [SIGN_IN_CANNOT]: {
        found: words.found,
        decide: words.decide,
        appUrl: project.appUrl,
        devLoginCommand: project.devLoginCommand,
      } satisfies CannotWords,
    },
    refresh: true,
    foldKey: pictureSignInFoldKey(projectId),
  });
}

/** Closes the project's picture sign-in card, if one is open. */
export function clearPictureSignInCard(deps: CardDeps, projectId: ProjectId): void {
  const card = findOpenByFoldKey(deps.state.db, projectId, pictureSignInFoldKey(projectId));
  if (card !== undefined) deps.inbox.resolve(card.id, RESOLVED);
}
