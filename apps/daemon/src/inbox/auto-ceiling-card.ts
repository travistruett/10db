import {
  BuilderOwns,
  CeilingMeasure,
  ProjectId,
  Urgency,
  type AutoCeilingTodayDto,
  type CardBrief,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAccountRow,
  getProject,
  hasAnsweredByFoldKey,
  listOpenByFoldKeyPrefix,
  markActivityAttention,
  type Json,
} from '@10db/db';
import { z } from 'zod';
import type { AutoCeiling } from '../accounts';
import type { StateStore } from '../events';
import { CardTier, decidedByBuilder } from './card-tier';
import { fitSentence, fitTitle } from './card-words';
import { storedBody } from './cause-detail';
import { postNotice } from './notice';
import { flagCard, type InboxService } from './service';

/** The `detail` key of a ceiling card: the project, the day and the Carry On Todays it was raised under. */
export const AUTO_CEILING_DETAIL = 'autoCeiling';

export const AutoCeilingChoice = { Carry: 'Carry On Today', Wait: 'Wait Until Tomorrow' } as const;
export type AutoCeilingChoice = (typeof AutoCeilingChoice)[keyof typeof AutoCeilingChoice];

const FOLD_PREFIX = 'auto-ceiling:';

/** One card for each project, day and allowance: a Carry On Today makes the next ceiling a new card. */
export const autoCeilingFoldKey = (projectId: ProjectId, day: string, carryOns: number): string =>
  `${FOLD_PREFIX}${projectId}:${day}:${String(carryOns)}`;

const FoldKey = /^auto-ceiling:.+:(\d{4}-\d{2}-\d{2}):\d+$/;

const AutoCeilingCardDetail = z.object({
  projectId: ProjectId,
  day: z.iso.date(),
  carryOns: z.int().nonnegative(),
});

/** A run the ceiling holds, as the card names it. */
export interface WaitingRun {
  readonly title: string;
}

/** The project fields the card reads. */
type CardProject = Pick<
  ProjectDto,
  | 'id'
  | 'name'
  | 'autoCeilingUsd'
  | 'autoCeilingShare'
  | 'autoCeilingSessions'
  | 'movedFromAccountId'
>;

function dollars(n: number): string {
  return Number.isInteger(n) ? `$${String(n)}` : `$${n.toFixed(2)}`;
}

function percent(share: number): string {
  return `${String(Math.round(share * 100))}%`;
}

function sessionCount(n: number): string {
  return `${String(n)} ${n === 1 ? 'session' : 'sessions'}`;
}

/** What Auto-start has done today and the limit it reached, in the unit of the measure that was passed. */
function passed(today: AutoCeilingTodayDto, project: CardProject): string {
  const allowance = 1 + today.carryOns;
  switch (today.reached) {
    case CeilingMeasure.Usd:
      return `It has spent ${dollars(today.usd)} today, its limit of ${dollars(project.autoCeilingUsd * allowance)}.`;
    case CeilingMeasure.Share:
      return `It has used ${percent(today.share)} of the plan's limit today, up to its own limit of ${percent(project.autoCeilingShare * allowance)}.`;
    case CeilingMeasure.Sessions:
      return `It has started ${sessionCount(today.unmeasured)} today, its limit.`;
    case null:
      return 'It is under its limit today.';
  }
}

/** One more ceiling's worth of the measure that was passed, in its unit. */
function anotherCeiling(today: AutoCeilingTodayDto, project: CardProject): string {
  switch (today.reached) {
    case CeilingMeasure.Usd:
      return dollars(project.autoCeilingUsd);
    case CeilingMeasure.Share:
      return `${percent(project.autoCeilingShare)} of the plan's limit`;
    case CeilingMeasure.Sessions:
    case null:
      return sessionCount(project.autoCeilingSessions);
  }
}

/** The card's fields: its title, body, options and the detail its answers read. */
export function autoCeilingCard(input: {
  readonly project: CardProject;
  readonly accountLabel: string;
  readonly today: AutoCeilingTodayDto;
  readonly waiting: readonly WaitingRun[];
}): {
  title: string;
  /** What the Activity notice of the first raising says: the title without its question. */
  notice: string;
  body: string;
  options: InboxOption[];
  detail: Record<string, Json>;
  brief: CardBrief;
} {
  const { project, today } = input;
  // A project that moved to its fallback account is on a metered one: the dollars are what the card is about.
  const onFallback = project.movedFromAccountId !== null && today.measure === CeilingMeasure.Usd;
  const notice = onFallback
    ? `Auto-start has spent ${dollars(Math.round(today.usd * 100) / 100)} today on your fallback account`
    : "Auto-start hit today's limit";
  const another = anotherCeiling(today, project);
  const waiting =
    input.waiting.length === 1 ? '1 waiting task' : `${String(input.waiting.length)} waiting tasks`;
  // The limit reached and the reset are the brief's, and what each answer does is the options': the body
  // says only what they don't, which tasks are held.
  const body = `Waiting: ${input.waiting.map((run) => run.title).join('; ')}.`;
  return {
    title: fitTitle(
      onFallback
        ? `Auto-start has spent ${dollars(Math.round(today.usd * 100) / 100)} today. Carry on?`
        : `${notice}. Carry on?`,
    ),
    notice,
    body,
    options: [
      {
        label: AutoCeilingChoice.Carry,
        description: `Starts the ${waiting} now and lets Auto-start do another ${another} today.`,
        undo: 'no',
      },
      {
        label: AutoCeilingChoice.Wait,
        description:
          'Keeps the tasks waiting. They start at local midnight, when the limit resets.',
        undo: 'yes',
      },
    ],
    detail: {
      [AUTO_CEILING_DETAIL]: { projectId: project.id, day: today.day, carryOns: today.carryOns },
    },
    brief: {
      happened: fitSentence(passed(today, project)),
      yours:
        'The limit is money you set for what Auto-start begins by itself, so only you can say whether to spend past it today.',
      did: [
        input.waiting.length === 1
          ? 'Held 1 task until you answer.'
          : `Held ${String(input.waiting.length)} tasks until you answer.`,
      ],
      ifLeft: 'The waiting tasks stay held until local midnight, when the limit resets.',
    },
  };
}

export interface AutoCeilingCards {
  /**
   * Raises the project's card for the runs it holds at today's ceiling: one for each fold key, none once
   * its card was answered, and its runs listed again while it stays open.
   */
  raise(projectId: ProjectId, waiting: readonly WaitingRun[]): void;
  /** Closes the open cards of an earlier day: the runs they held have been released by the new day. */
  closeEarlierDays(): void;
}

export function createAutoCeilingCards(deps: {
  readonly state: StateStore;
  readonly inbox: Pick<InboxService, 'withdraw'>;
  readonly ceiling: Pick<AutoCeiling, 'today' | 'day'>;
}): AutoCeilingCards {
  const db = deps.state.db;
  return {
    raise(projectId, waiting) {
      const today = deps.ceiling.today(projectId);
      if (today.reached === null || waiting.length === 0) return;
      const foldKey = autoCeilingFoldKey(projectId, today.day, today.carryOns);
      if (hasAnsweredByFoldKey(db, projectId, foldKey)) return;
      const project = getProject(db, projectId);
      const card = autoCeilingCard({
        project,
        accountLabel: getAccountRow(db, project.accountId).label,
        today,
        waiting,
      });
      const open = findOpenByFoldKey(db, projectId, foldKey);
      // Written again only when it says something new, so a tick that finds the same runs changes nothing.
      if (open?.body === storedBody(card.body) && open.title === card.title) return;
      deps.state.write((ctx) => {
        flagCard(ctx, {
          projectId,
          tier: CardTier.Ask,
          urgency: Urgency.Normal,
          closesWhen: {
            by: 'withdrawn',
            when: 'a later day closes it (closeEarlierDays); an answer closes it',
          },
          decision: decidedByBuilder(BuilderOwns.Money),
          brief: card.brief,
          workstreamId: null,
          title: card.title,
          body: card.body,
          options: card.options,
          detail: card.detail,
          foldKey,
          refresh: open !== undefined,
        });
        // The card's first raising is what the Activity icon's dot reports; the same card listing more runs is not.
        if (open !== undefined) return;
        markActivityAttention(ctx);
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId,
          taskId: null,
          key: foldKey,
          tone: 'warning',
          line: card.notice,
          body: card.body,
        });
      });
    },
    closeEarlierDays() {
      const today = deps.ceiling.day();
      for (const open of listOpenByFoldKeyPrefix(db, FOLD_PREFIX)) {
        const day = FoldKey.exec(open.foldKey)?.[1];
        if (day !== undefined && day !== today) deps.inbox.withdraw(open.id);
      }
    },
  };
}

/**
 * Acts on a ceiling card's answer before the inbox records it. Carry On Today raises the day's allowance
 * (`carryOn` also wakes the scheduler); Wait Until Tomorrow changes nothing, and the answered card keeps
 * its fold key, so no tick raises it again that day.
 */
export function createAutoCeilingAnswers(deps: {
  carryOn(projectId: ProjectId, day: string): void;
}): (item: InboxItemDto, answer: InboxAnswer) => void {
  return (item, answer) => {
    // The detail is JSON read back from the database: a boundary, so parse it.
    const parsed = AutoCeilingCardDetail.safeParse(item.detail?.[AUTO_CEILING_DETAIL]);
    if (!parsed.success) return;
    if (answer.choice === AutoCeilingChoice.Carry)
      deps.carryOn(parsed.data.projectId, parsed.data.day);
  };
}
