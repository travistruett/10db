import {
  clipText,
  INBOX_OPTION_LABEL_MAX,
  ACCOUNT_CARD_DETAIL,
  AccountCardChoice,
  AccountKind,
  AccountPauseReason,
  AccountProblem,
  accountDisplayName,
  BedrockSettings,
  BuilderOwns,
  HARNESS_LABEL,
  decisionDetail,
  withBrief,
  type CardBrief,
  type CardDecision,
  needsSecret,
  signInHarnessOf,
  signsInWithLogin,
  type AccountDto,
  type AccountId,
  type AccountRefusal,
  type InboxOption,
  type SupportedAccountKind,
  type ProjectDto,
  Urgency,
} from '@10db/contracts';
import type { AccountRow, Json, TaskWithChosenModel } from '@10db/db';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  decidedByRule,
  fitSentence,
  fitTitle,
  type CardClosesWhen,
  type FlagInput,
  type StoredTier,
} from '../inbox';
import { signInCommand, signInCommandFor } from '../environment';
import type { NamedModel } from '../catalogue';
import type { CapStatus } from './cap';
import type { UsageReport } from './usage-reports';

export interface AccountCard {
  readonly tier: StoredTier;
  readonly urgency: Urgency;
  readonly closesWhen: CardClosesWhen;
  readonly decision: CardDecision;
  readonly title: string;
  readonly body: string;
  readonly foldKey: string;
  readonly detail: Record<string, Json>;
  readonly options?: readonly InboxOption[];
  readonly brief?: CardBrief;
}

/** The longest an account's or project's name runs in a title or sentence of a card: the rest is cut. */
const NAME_ROOM = 20;
const named = (name: string): string => clipText(name, NAME_ROOM);

/**
 * What a card says as the fields `InboxService.flag` takes, brief included, so each place that raises one
 * writes the same card.
 */
export function cardFields(
  card: AccountCard,
): Pick<
  FlagInput,
  | 'tier'
  | 'urgency'
  | 'closesWhen'
  | 'decision'
  | 'title'
  | 'body'
  | 'detail'
  | 'foldKey'
  | 'options'
  | 'brief'
> {
  return {
    tier: card.tier,
    urgency: card.urgency,
    closesWhen: card.closesWhen,
    decision: card.decision,
    title: card.title,
    body: card.body,
    detail: card.detail,
    foldKey: card.foldKey,
    ...(card.options ? { options: card.options } : {}),
    ...(card.brief ? { brief: card.brief } : {}),
  };
}

/**
 * The detail an open card is reworded to: the card's own, with its brief and decision, which a reword replaces
 * along with the rest of the detail.
 */
export function rewordedDetail(card: AccountCard): Record<string, Json> {
  const said = card.brief ? withBrief(card.detail, card.brief, card.options) : card.detail;
  return { ...said, ...decisionDetail(card.decision) };
}

/** Cards about an account fold per project on what they are about. */
export function accountFoldKey(id: AccountId, ...parts: readonly string[]): string {
  return ['account', id, ...parts].join(':');
}

const money = (usd: number): string => `$${usd.toFixed(2)}`;

function detail(
  account: AccountRow,
  reason: AccountPauseReason | null,
  problem: AccountProblem | null,
  seenIdentity: string | null,
  extra: Record<string, Json> = {},
): Record<string, Json> {
  return {
    [ACCOUNT_CARD_DETAIL]: { accountId: account.id, reason, problem, seenIdentity, ...extra },
  };
}

/** The agent that runs the account's sessions, as a card names it; an account that runs none has no card. */
const agentOf = (account: Pick<AccountRow, 'kind' | 'label' | 'settings'>): string =>
  HARNESS_LABEL[signInHarnessOf(account.kind)];

export function signInAgain(account: AccountRow): string {
  if (signsInWithLogin(account.kind)) return `Sign in again with: ${signInCommandFor(account)}`;
  if (account.kind === AccountKind.Bedrock) {
    const settings = BedrockSettings.safeParse(account.settings);
    if (settings.success && settings.data.awsProfile !== null)
      return `Sign in again with: aws sso login --profile ${settings.data.awsProfile}`;
  }
  return `Check the account's key, then set it again in Settings › Accounts › ${account.label}.`;
}

/** The exact step that fixes the problem for this account (accounts spec §5 "Expired credentials"). */
export function fixFor(account: AccountRow, problem: AccountProblem): string {
  switch (problem) {
    case AccountProblem.SignedOut:
      return `${signInAgain(account)} Then choose Resume.`;
    case AccountProblem.Unconfirmed:
      return `Confirm the login ${account.label} runs as, here or in Settings › Accounts › ${account.label}.`;
    case AccountProblem.IdentityMismatch:
      return signsInWithLogin(account.kind)
        ? `If that is the right account, confirm it; otherwise sign in again with: ${signInCommandFor(account)} and choose Resume.`
        : `Check the account's key and its expected organization in Settings › Accounts › ${account.label}, then choose Resume.`;
    case AccountProblem.WrongCredentials:
      return `10db strips every other credential, so a newer ${agentOf(account)} may read a different variable; the system check names the version 10db's checks were verified on.`;
    case AccountProblem.SecretMissing:
    case AccountProblem.SecretChanged:
      return `Set the secret in Settings › Accounts › ${account.label}; the account resumes when it is saved.`;
    case AccountProblem.KeychainUnavailable:
      return "Unlock the login Keychain, and allow 10db's access if macOS asks, then choose Resume.";
    case AccountProblem.CannotBill:
      return "Check the account's billing with its provider, then choose Resume.";
    case AccountProblem.NoUsableModel:
      return `Choose a model for each tier under Settings › Accounts › ${account.label}, or wait for the account's model list to change, then choose Resume.`;
    case AccountProblem.StartTimeout:
      // Only a subscription is paused for this, but the card must not name a command that does not apply.
      return signsInWithLogin(account.kind)
        ? `${agentOf(account)} starts slowly when the Mac is under load, so choose Resume once the load settles. If the account is signed out after all, sign in with: ${signInCommandFor(account)} first.`
        : `${agentOf(account)} starts slowly when the Mac is under load, so choose Resume once the load settles.`;
  }
}

/** The fold key part of the card that offers a project the way back. */
export const MOVE_BACK_CARD = 'available';

/** What an account still needs before work can run on it; a move there waits until it has it. */
function stillNeeds(account: AccountDto): string {
  if (signsInWithLogin(account.kind) && account.expectedIdentity === null)
    return ' (needs sign-in)';
  if (needsSecret(account.kind, account.settings) && !account.secretSet) return ' (needs a secret)';
  return '';
}

/** How an option names an account the project could move to. */
const offered = (account: AccountDto): string =>
  `${accountDisplayName(account)}${stillNeeds(account)}`;

/** A move answer's label, cut to the longest a card's answer may be: an account's name can carry its email and id. */
const moveChoice = (text: string): string => clipText(text, INBOX_OPTION_LABEL_MAX);

/**
 * A usage limit paused every lane on the account. The card offers to continue the project on each
 * account it could move to now (accounts spec §6); a lane in flight starts there from its handoff.
 */
export function usageLimitCard(
  account: AccountRow,
  until: Date | null,
  project: ProjectDto,
  targets: readonly AccountDto[],
): AccountCard {
  const moves = targets.map((t) => ({
    choice: moveChoice(`Continue on ${offered(t)}`),
    accountId: t.id,
  }));
  const paused =
    until === null
      ? 'until the account is fixed.'
      : `until ${until.toISOString()}. Work resumes automatically.`;
  const options: InboxOption[] = [
    ...moves.map((m) => ({
      label: m.choice,
      description:
        "Runs the project's tasks there from their latest handoff. 10db moves it back once the limit resets.",
    })),
    {
      label: AccountCardChoice.Later,
      description: 'Keeps the tasks paused until the account is available again.',
    },
  ];
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.Money),
    title: fitTitle(
      moves.length > 0
        ? `${named(account.label)} hit its usage limit. Continue on another account?`
        : `${named(account.label)} hit its usage limit`,
    ),
    brief: {
      happened: fitSentence(
        until === null
          ? 'Every task on the account is paused until it is fixed.'
          : 'Every task on the account is paused, and work resumes by itself once the limit resets.',
      ),
      yours:
        moves.length > 0
          ? "Continuing on another account runs the project's tasks on that account's plan or key, so only you can say whether to."
          : 'No other account can take the project now. Only you can add one in Settings › Accounts.',
      did: ["Stopped the account's running sessions and paused its tasks."],
      ifLeft: 'The tasks stay paused, and go on by themselves once the account is available again.',
    },
    body: `Every task on ${account.label} is paused ${paused}${
      moves.length > 0
        ? ` Or continue ${project.name} on another account now: each task's next session runs there from its latest handoff, and 10db moves it back by itself once ${account.label} is available again.`
        : ''
    }`,
    foldKey: accountFoldKey(account.id, AccountPauseReason.UsageLimit),
    detail: detail(account, AccountPauseReason.UsageLimit, null, null, { moves }),
    // Later is always offered, so a stale move choice is refused rather than recorded as an answer.
    options,
  };
}

export const USAGE_HIGH_CARD = 'usage_high';
export const MOVED_CARD = 'moved';

const LIMIT_NAMES: Readonly<Record<string, string>> = {
  five_hour: '5-hour limit',
  seven_day: 'weekly limit',
  seven_day_overage_included: 'weekly limit',
  overage: 'extra-usage limit',
};

const WEEKLY_LIMIT_PREFIX = 'seven_day_';

/** A key's model segment as an ID is written with underscores: `vendor-model-2` is `vendor_model_2`. */
const keyOf = (id: string): string => id.toLowerCase().replaceAll(/[^a-z0-9]+/g, '_');

/**
 * How a card names the limit a session reported. A model's weekly limit is named after the catalogue's name for
 * the one model its key names, else from the key's words; a limit 10db hasn't seen reads as the usage limit.
 */
export function limitName(limitType: string | null, models: readonly NamedModel[] = []): string {
  if (limitType === null) return 'usage limit';
  const known = LIMIT_NAMES[limitType];
  if (known !== undefined) return known;
  if (!limitType.startsWith(WEEKLY_LIMIT_PREFIX) || limitType === WEEKLY_LIMIT_PREFIX)
    return 'usage limit';
  const tail = limitType.slice(WEEKLY_LIMIT_PREFIX.length);
  const named = models.filter((m) => keyOf(m.id) === tail);
  const [only] = named;
  if (only !== undefined && named.length === 1) return `weekly ${only.name} limit`;
  const words = tail
    .split('_')
    .filter((word) => word !== '')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`);
  return `weekly ${words.join(' ')} limit`;
}

/** "is at 96% of its 5-hour limit", or "reached its 5-hour limit" at the limit itself. */
function standing(report: UsageReport, models: readonly NamedModel[]): string {
  const limit = limitName(report.limitType, models);
  if (report.status === 'rejected' || report.utilization === null) return `reached its ${limit}`;
  return `is at ${String(Math.round(report.utilization * 100))}% of its ${limit}`;
}

function usageDetail(report: UsageReport): Record<string, Json> {
  return {
    usage: {
      limitType: report.limitType,
      utilization: report.utilization,
      resetsAt: report.resetsAt?.toISOString() ?? null,
    },
  };
}

/** The project had no usable fallback when it crossed its threshold: the builder picks where it goes. */
export function usageHighCard(
  project: ProjectDto,
  account: AccountRow,
  targets: readonly AccountDto[],
  report: UsageReport,
  models: readonly NamedModel[] = [],
): AccountCard {
  const moves = targets.map((t) => ({
    choice: moveChoice(`Move to ${offered(t)}`),
    accountId: t.id,
  }));
  const resets = report.resetsAt ? ` It resets at ${report.resetsAt.toISOString()}.` : '';
  const reached = report.status === 'rejected' || report.utilization === null;
  const common = {
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'usage drops below the threshold (limits)' } as const,
    foldKey: accountFoldKey(account.id, USAGE_HIGH_CARD),
    detail: detail(account, null, null, null, { moves, ...usageDetail(report) }),
  };
  // With nowhere to move it, the project just stays: that is told, not asked.
  if (moves.length === 0)
    return {
      ...common,
      tier: CardTier.Status,
      decision: decidedByRule(),
      title: fitTitle(
        reached
          ? `${named(account.label)} reached its limit`
          : `${named(account.label)} is near its limit`,
      ),
      body: `No other account can take the project now, so it stays on this account until the limit. A session on ${account.label} reported that it ${standing(report, models)}.${resets}`,
    };
  return {
    ...common,
    tier: CardTier.Ask,
    decision: decidedByBuilder(BuilderOwns.Money),
    title: fitTitle(
      reached
        ? `${named(account.label)} reached its limit. Move to another account?`
        : `${named(account.label)} is near its limit. Move to another account?`,
    ),
    brief: {
      happened: fitSentence(`A session reported that the account ${standing(report, models)}.`),
      yours:
        "Moving the project runs its tasks on another account's plan or key, so only you can say where its work should run.",
      did: ['Left the project where it is: nothing moves unless you choose it.'],
      ifLeft: 'The project stays on this account, and this card stays until usage drops.',
    },
    body: `A session on ${account.label} reported that it ${standing(report, models)}.${resets} Moving asks each running task of ${project.name} on ${account.label} to hand off, then runs its next sessions on the account you pick, and 10db moves it back by itself once the limit resets.`,
    options: [
      ...moves.map((m) => ({
        label: m.choice,
        description:
          'Asks each running task to hand off, then runs the project there. 10db moves it back once the limit resets.',
      })),
      {
        label: AccountCardChoice.Later,
        description: 'Keeps the project on this account for now.',
      },
    ],
  };
}

/** The fold key part of the card that asks what to do when the fallback cannot run a task's chosen model. */
export const CHOSEN_MODEL_CARD = 'chosen_model';

/** The `detail` key of that card; it holds the answer that clears the tasks' models (`ClearModels`). */
export const CLEAR_MODELS_DETAIL = 'clearModels';

/** What the card's Clear answer does: the answer's label and the tasks whose chosen model it clears. */
interface ClearModels {
  readonly choice: string;
  readonly taskIds: string[];
}

/**
 * The project's fallback cannot run the model some tasks in flight were given, and 10db never runs a chosen
 * model on another, so it did not move the project. The builder picks: move anyway (those tasks wait
 * there), clear their models and move, or stay.
 */
export function chosenModelCard(
  project: ProjectDto,
  account: AccountRow,
  fallback: AccountDto,
  tasks: readonly TaskWithChosenModel[],
  report: UsageReport,
  models: readonly NamedModel[] = [],
): AccountCard {
  const names = tasks.map((t) => `"${t.title}"`).join(', ');
  const chosen = [...new Set(tasks.map((t) => t.model))].join(', ');
  const moveAnyway = moveChoice(`Move to ${offered(fallback)} anyway`);
  const clear = {
    choice: AccountCardChoice.ClearModelAndMove,
    taskIds: tasks.map((t) => t.id),
  } satisfies ClearModels;
  const those = tasks.length === 1 ? 'the task' : 'those tasks';
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the project moves or usage drops below the threshold (limits)',
    },
    decision: decidedByBuilder(BuilderOwns.Money),
    brief: {
      happened: fitSentence(
        `The project stayed on ${named(account.label)} because ${named(fallback.label)} can't run the model chosen for ${tasks.length === 1 ? 'one task' : `${String(tasks.length)} tasks`}.`,
      ),
      yours:
        'You chose the model and the account is your billing line, so only you can say whether to keep the model, change it, or wait.',
      did: [
        "Checked the fallback account's models: the chosen one is not among them.",
        `Left the project on ${named(account.label)}.`,
      ],
      ifLeft: `The project stays on ${named(account.label)}, and its work waits while that account is at its limit.`,
    },
    title: fitTitle("The fallback account can't run a task's chosen model"),
    body: `${project.name} names ${accountDisplayName(fallback)} as its fallback, but it cannot run ${chosen}, the model chosen for ${names}, and 10db never runs a chosen model on another one, so it did not move ${project.name}. A session on ${account.label} reported that it ${standing(report, models)}. Move anyway and those tasks wait on ${fallback.label} until you choose another model; clear their models and 10db picks one on ${fallback.label}; or stay on ${account.label}.`,
    foldKey: accountFoldKey(account.id, CHOSEN_MODEL_CARD),
    detail: {
      ...detail(account, null, null, null, {
        moves: [
          { choice: moveAnyway, accountId: fallback.id },
          { choice: clear.choice, accountId: fallback.id },
        ],
        ...usageDetail(report),
      }),
      [CLEAR_MODELS_DETAIL]: clear,
    },
    options: [
      {
        label: moveAnyway,
        description: `Hands off and runs the project on ${named(fallback.label)}. ${those === 'the task' ? 'The task waits' : 'Those tasks wait'} there until you choose another model.`,
      },
      {
        label: clear.choice,
        description: `Clears the chosen model of ${those}, so 10db picks one on ${named(fallback.label)}, then moves the project there.`,
      },
      {
        label: AccountCardChoice.Later,
        description: `Keeps the project on ${named(account.label)} for now.`,
      },
    ],
  };
}

/** 10db moved the project to its fallback on its own; the card says what and why, and holds no work. */
export function movedCard(
  project: ProjectDto,
  account: AccountRow,
  fallback: AccountDto,
  report: UsageReport,
  models: readonly NamedModel[] = [],
): AccountCard {
  const handedOff =
    report.status === 'rejected' ? '' : ' after asking its running tasks to hand off';
  return {
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Money),
    title: fitTitle(`10db moved ${named(project.name)} to its fallback account`),
    brief: {
      happened: fitSentence(
        `${named(account.label)} ${standing(report, models)}, so the project now runs on ${named(fallback.label)}.`,
      ),
      yours:
        "The project's billing line is yours, so only you can say whether it stays on the fallback or goes back.",
      did: [
        handedOff === ''
          ? 'Moved the project.'
          : 'Asked its running tasks to hand off, then moved the project.',
      ],
      ifLeft: `The project goes back to ${named(account.label)} by itself once its limit resets.`,
    },
    body: `A session on ${account.label} reported that it ${standing(report, models)}. ${project.name} names ${accountDisplayName(fallback)} as its fallback, so 10db moved it there${handedOff}. Each task's next session runs on ${fallback.label} from its latest handoff; work neither committed nor handed off stays behind. 10db moves it back by itself once ${account.label}'s limit resets, unless you choose Stay.`,
    foldKey: accountFoldKey(account.id, MOVED_CARD),
    detail: detail(account, null, null, null, {
      moves: [{ choice: AccountCardChoice.MoveBack, accountId: account.id }],
      moveBack: true,
      ...usageDetail(report),
    }),
    // The move is done; the builder can undo it, or keep the project where it is and stop the reminder.
    options: [
      {
        label: AccountCardChoice.MoveBack,
        description: `Runs the project on ${named(account.label)} again, from each task's latest handoff.`,
      },
      {
        label: AccountCardChoice.Stay,
        description: `Keeps the project on ${named(fallback.label)} and doesn't ask to move it back.`,
      },
    ],
  };
}

/** The account a project left for its usage limit is free again; nothing moves until the builder says so. */
export function moveBackCard(
  project: ProjectDto,
  from: AccountRow,
  current: AccountRow,
): AccountCard {
  const reset =
    project.moveBackAt === null
      ? "10db can't tell whether that limit has reset, since the agent didn't say when"
      : 'that limit has reset';
  return {
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Money),
    title: fitTitle(`${named(from.label)} is available again. Move work back?`),
    brief: {
      happened: fitSentence(
        `The project moved to ${named(current.label)} at the limit, and ${reset}.`,
      ),
      yours:
        "Moving back runs the project's tasks on that account's plan or key, so only you can choose.",
      did: ['Left the project where it is: nothing moves until you say so.'],
      ifLeft: 'The project stays where it is, and this card stays until you answer.',
    },
    body: `${project.name} moved to ${current.label} when ${from.label} reached its usage limit, and ${reset}. Move it back, and each task's next session runs on ${from.label} from its latest handoff; or stay on ${current.label}.`,
    foldKey: accountFoldKey(from.id, MOVE_BACK_CARD),
    detail: detail(from, null, null, null, {
      moves: [{ choice: AccountCardChoice.MoveBack, accountId: from.id }],
      moveBack: true,
    }),
    options: [
      {
        label: AccountCardChoice.MoveBack,
        description: `Runs the project on ${named(from.label)} again, from each task's latest handoff.`,
      },
      {
        label: AccountCardChoice.Stay,
        description: `Keeps the project on ${named(current.label)}.`,
      },
    ],
  };
}

/** The `detail` key of a cap card; it holds the raise its option offers (`CapRaise`). */
export const CAP_RAISE_DETAIL = 'capRaise';

/** The raise a cap card offers: the account, the answer's label and the cap it sets. */
interface CapRaise {
  readonly accountId: AccountId;
  readonly choice: string;
  readonly toUsd: number;
}

/** A whole-dollar cap, a $10 step clear of what is spent (or of the old cap, if that is higher). */
export function raisedCap(cap: CapStatus): number {
  return Math.ceil((Math.max(cap.capUsd, cap.spentUsd) + 10) / 10) * 10;
}

/**
 * The card's body, option and detail are rewritten as running sessions end, so they show the final
 * overshoot. Raise cap sets the cap it names and lifts the pause; waiting for the month's end needs no answer.
 */
export function capCard(account: AccountRow, cap: CapStatus): AccountCard {
  const over = cap.spentUsd - cap.capUsd;
  const toUsd = raisedCap(cap);
  const choice = `Raise cap to ${money(toUsd).replace('.00', '')}`;
  const options: InboxOption[] = [
    {
      label: choice,
      description: `Sets the monthly cap to ${money(toUsd)} and lets the work run.`,
    },
  ];
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.Money),
    title: fitTitle(`${named(account.label)} reached its monthly cap. Raise it?`),
    brief: {
      happened: fitSentence(
        `${money(cap.spentUsd)} of its ${money(cap.capUsd)} cap is spent this month${over > 0 ? `, ${money(over)} over` : ''}, so new sessions wait.`,
      ),
      yours:
        'The cap is money you set, so only you can raise it, or leave it until the month turns.',
      did: ['Paused new sessions on the account. Sessions already running finish.'],
      ifLeft: 'New sessions wait until the cap is raised or the month turns.',
    },
    body: `${money(cap.spentUsd)} of its ${money(cap.capUsd)} cap is spent in ${cap.window.month}${over > 0 ? `, ${money(over)} over` : ''}. New sessions on ${account.label} wait until ${cap.window.end.toISOString()} or until the cap is raised: choose ${choice} to raise it now. Sessions already running finish, and this card shows what they add.`,
    foldKey: accountFoldKey(account.id, AccountPauseReason.MonthlyCap),
    detail: {
      ...detail(account, AccountPauseReason.MonthlyCap, null, null),
      [CAP_RAISE_DETAIL]: { accountId: account.id, choice, toUsd } satisfies CapRaise,
    },
    options,
  };
}

/** What a refusal says in a clause of the card's own words; the agent's message is the body's. */
const REFUSED_CLAUSE: Readonly<Record<AccountProblem, string>> = {
  [AccountProblem.SignedOut]: 'The account is signed out',
  [AccountProblem.Unconfirmed]: "The account's login is not confirmed",
  [AccountProblem.IdentityMismatch]:
    'The account is signed in as a different login than the one 10db recorded',
  [AccountProblem.WrongCredentials]: "The agent reports credentials the account can't run on",
  [AccountProblem.SecretMissing]: "The account's secret is missing",
  [AccountProblem.SecretChanged]: "The account's secret changed",
  [AccountProblem.KeychainUnavailable]: "The Mac's Keychain could not be read",
  [AccountProblem.CannotBill]: "The provider says the account can't be billed",
  [AccountProblem.NoUsableModel]: 'The account has no model 10db may run',
  [AccountProblem.StartTimeout]: 'The account was too slow to start',
};

/** A refusal names what Claude Code reported in the body and the detail only; never in logs. */
export function refusedCard(account: AccountRow, refusal: AccountRefusal): AccountCard {
  const seen =
    refusal.seenIdentity === null ? '' : ` ${agentOf(account)} reported ${refusal.seenIdentity}.`;
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`Sessions on ${named(account.label)} are being refused`),
    brief: {
      happened: fitSentence(
        `${REFUSED_CLAUSE[refusal.problem]}, so its tasks wait until it is fixed.`,
      ),
      yours:
        'Only you can sign in, change the key or settle the login, so only you can say when to try the account again.',
      did: ["Paused the account's tasks until it is fixed."],
      ifLeft: "The account's tasks stay waiting. Resume it later from Settings › Accounts.",
    },
    body: `${refusal.message}.${seen} ${account.label}'s work waits until the account is fixed. ${fixFor(account, refusal.problem)}`,
    foldKey: accountFoldKey(account.id, AccountPauseReason.Refused, refusal.problem),
    detail: detail(account, AccountPauseReason.Refused, refusal.problem, refusal.seenIdentity),
    options: [
      ...(signsInWithLogin(account.kind) && refusal.seenIdentity !== null
        ? [
            {
              label: AccountCardChoice.Confirm,
              description: `Confirms ${refusal.seenIdentity} as the login the account runs as, and tries it again.`,
            },
          ]
        : []),
      {
        label: AccountCardChoice.Resume,
        description: 'Tries the account again now. Fix it first.',
      },
      {
        label: AccountCardChoice.Later,
        description: 'Keeps its tasks waiting. Resume it later from Settings › Accounts.',
      },
    ],
  };
}

function reportedIdentity(kind: SupportedAccountKind): string {
  switch (kind) {
    case AccountKind.CodexSignin:
      return 'this email and workspace';
    case AccountKind.ClaudeSubscription:
    case AccountKind.AnthropicApiKey:
    case AccountKind.Bedrock:
    case AccountKind.OpenRouter:
      return 'this email';
  }
}

/**
 * For an account on its own directory: the builder confirms the identity the agent reported (spec
 * §5), a subscription's email, or a ChatGPT plan's email and workspace together.
 */
export function confirmCard(account: AccountRow, email: string): AccountCard {
  const reported = reportedIdentity(account.kind);
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`${named(account.label)} is signed in. Confirm its login?`),
    brief: {
      happened: 'The agent is signed in, but 10db has no confirmed login for this account yet.',
      yours: 'Only you know whether this is the login you meant this account to run as.',
      did: ['Read the login the agent is signed in as.'],
      ifLeft: "The account's tasks wait until you confirm it or sign in as another login.",
    },
    body: `${agentOf(account)} in ${account.configDir ?? `${agentOf(account)}'s default directory`} is signed in as ${email}. Confirm it, and ${account.label}'s sessions run only while they report ${reported}.`,
    foldKey: accountFoldKey(account.id, AccountProblem.Unconfirmed),
    detail: detail(account, null, AccountProblem.Unconfirmed, email),
    options: [
      {
        label: AccountCardChoice.Confirm,
        description: `Records ${email} as the login ${named(account.label)} runs as, and lets its tasks start.`,
      },
      { label: AccountCardChoice.Later, description: 'Keeps its tasks waiting.' },
    ],
  };
}

/**
 * A subscription with no login. `why` is what the probe met when it got no answer at all: a signed-out
 * directory may report nothing, so that gets the sign-in command too.
 */
export function signInCard(account: AccountRow, why: string | null = null): AccountCard {
  const seen =
    why === null
      ? `${agentOf(account)} is not signed in for ${account.label}`
      : `${why}, so ${account.label} may be signed out`;
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`${named(account.label)} needs you to sign in again`),
    brief: {
      happened: 'The agent is not signed in for this account, so its tasks wait.',
      yours: 'Only you can sign in, in a terminal on this Mac.',
      did: ['Tried the account and found no login.'],
      ifLeft: "10db tries again every minute, and the account's tasks wait until it finds a login.",
    },
    body: `${seen}. Its work waits; 10db tries again in a minute. Sign in with: ${signInCommandFor(account)}, then choose Check Again to try now.`,
    foldKey: accountFoldKey(account.id, AccountProblem.SignedOut),
    detail: detail(account, null, AccountProblem.SignedOut, null),
    options: [checkAgain()],
  };
}

/** Probe the account now instead of at the next minute; what the cards that wait for a fix answer. */
const checkAgain = (): InboxOption => ({
  label: AccountCardChoice.CheckAgain,
  description: 'Checks the account again now, not at the next minute. Fix it first.',
});

/**
 * The default account's identity is recorded from its first probe without a Confirm (it is the builder's current
 * login), so this status says which login that was. It holds no work, and Settings › Accounts re-checks the
 * login and confirms another, so it offers no answer.
 */
export function recordedCard(account: AccountRow, email: string): AccountCard {
  return {
    tier: CardTier.Status,
    urgency: Urgency.Low,
    closesWhen: { by: 'withdrawn', when: 'the account is removed or pointed at another directory' },
    decision: decidedByRule(),
    title: fitTitle(`10db recorded the login ${named(account.label)} runs as`),
    body: [
      `10db recorded the login the account's agent was signed in as, and runs its sessions only while they report it.`,
      `The login is ${email}, from ${account.configDir ?? "Claude Code's default directory"}.`,
      `To run ${account.label} as another login, sign in as it with: ${signInCommand(account.configDir)}, then confirm it in Settings › Accounts, which checks the login again.`,
    ].join('\n'),
    foldKey: accountFoldKey(account.id, 'recorded'),
    detail: detail(account, null, null, email),
  };
}

export function secretCard(account: AccountRow): AccountCard {
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`${named(account.label)} needs its secret set`),
    brief: {
      happened: 'The account has no secret yet, so its tasks wait.',
      yours: "Only you can set the account's key, in Settings › Accounts.",
      did: ['Checked the account and found no secret.'],
      ifLeft: "The account's tasks wait until its secret is set. 10db checks again every minute.",
    },
    body: `${account.label} has no secret yet, so its work waits. ${fixFor(account, AccountProblem.SecretMissing)}`,
    foldKey: accountFoldKey(account.id, AccountProblem.SecretMissing),
    detail: detail(account, null, AccountProblem.SecretMissing, null),
    options: [checkAgain()],
  };
}

/** A first-party directory that reports credentials a subscription can't run on; signing in doesn't change that. */
export function credentialsCard(account: AccountRow, refusal: AccountRefusal): AccountCard {
  return {
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the account is ready or the pause ends (accounts/stale-cards)',
    },
    decision: decidedByBuilder(BuilderOwns.YourHands),
    title: fitTitle(`${named(account.label)} has credentials it can't run on`),
    brief: {
      happened: "The agent reports credentials this account can't run on, so its tasks wait.",
      yours: 'Only you can change which credentials the agent reads. Signing in again does not.',
      did: ['Probed the account and read what the agent reports.'],
      ifLeft: "The account's tasks wait, and 10db checks again every minute.",
    },
    body: `${refusal.message}. ${account.label}'s work waits; 10db tries again in a minute. ${fixFor(account, AccountProblem.WrongCredentials)}`,
    foldKey: accountFoldKey(account.id, AccountProblem.WrongCredentials),
    detail: detail(account, null, AccountProblem.WrongCredentials, null),
    options: [checkAgain()],
  };
}

/** The detail key a start-failure card is found by: the account it speaks for and whether it asks. */
export const START_FAILED_DETAIL = 'startFailed';
const START_FAILED = 'start_failed';

/** The fold key of an account's start-failure card; one per account in each project. */
export const startFailedFoldKey = (id: AccountId): string => accountFoldKey(id, START_FAILED);

/**
 * Sessions on the account failed before their first prompt, on a cause that may pass: its runs wait 1, 5
 * and then 15 minutes between tries. A status until a run has waited three times, an ask after. It closes
 * when a session on the account takes a turn, or when no run is waiting any more.
 */
export function startFailedCard(
  account: AccountRow,
  cause: string,
  asks: boolean,
  outage = false,
): AccountCard {
  const why = cause.replace(/\s*No (prompt|message) was sent\.?\s*$/, '').replace(/[.\s]+$/, '');
  // Only the cause itself is read: a printed log tail can mention a token or a login on any failure.
  const authFailure = /sign(ed)?[ -]?(in|out)|credential|expired|unauthori[sz]ed|login|token/i.test(
    why.split(' Codex printed:')[0] ?? why,
  );
  // A status is 10db's own to settle; only the ask after the third wait is the builder's.
  const decision = asks ? decidedByBuilder(BuilderOwns.YourHands) : decidedByRule();
  return {
    tier: asks ? CardTier.Ask : CardTier.Status,
    urgency: asks ? Urgency.High : Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: outage
        ? 'a probe of the account passes, or the builder resumes it'
        : 'a session on the account sends its first prompt, or no run on it waits to start (accounts/stale-cards)',
    },
    decision,
    title: fitTitle(
      asks
        ? `${named(account.label)} still can't start its sessions`
        : `${named(account.label)} can't start its sessions`,
    ),
    ...(asks
      ? {
          brief: {
            happened: fitSentence(
              outage
                ? 'It has been unreachable for two hours, so 10db paused it and checks it again every few minutes.'
                : 'Its sessions failed before their first prompt three tries in a row.',
            ),
            yours: authFailure
              ? 'Only you can sign the account in again.'
              : "If the failure lasts, only you can check the provider's status and this Mac's network.",
            did: [
              outage
                ? 'Paused the account and probed it again.'
                : 'Tried again after 1 minute, then 5, then 15.',
            ],
            ifLeft:
              "The account's tasks keep waiting, and 10db keeps trying. The card closes itself once a session starts.",
          },
        }
      : {}),
    body: [
      `${agentOf(account)} did not get as far as its first prompt, so nothing ran and nothing was lost.`,
      `What it reported: ${why}.`,
      outage
        ? `${account.label} has been unreachable for two hours. 10db paused it and checks it again every few minutes; its work waits.`
        : asks
          ? `${account.label}'s work keeps waiting and 10db tries again every 15 minutes.`
          : `${account.label}'s work waits and 10db tries again after 1 minute, then 5, then 15.`,
      authFailure
        ? signInAgain(account)
        : `This looks like a provider or network failure, which 10db is retrying: nothing needs doing unless it lasts, and then check the provider's status and this Mac's network.`,
      outage
        ? 'This card closes itself when a check of the account passes, or when you resume it in Settings.'
        : 'This card closes itself when a session starts.',
    ].join(' '),
    foldKey: startFailedFoldKey(account.id),
    detail: {
      ...detail(account, null, null, null),
      [START_FAILED_DETAIL]: { accountId: account.id, ask: asks },
    },
  };
}
