import {
  BuilderOwns,
  CARD_OPENS,
  clipText,
  ResearchRunState,
  Urgency,
  type ProjectId,
  type ResearchRunDto,
} from '@10db/contracts';
import { CardTier, decidedByBuilder, type InboxService } from '../inbox';

/** The fold key of a run's card, so a repeat of it changes nothing. */
const foldKeyOf = (run: Pick<ResearchRunDto, 'id'>): string => `radar-report:${run.id}`;

/**
 * Tells the builder a run ended. A report with an open Act or Try finding is an Inbox card that opens the
 * report; one with neither is an Activity notice that asks nothing; a failed run is a card with its reason.
 */
const REPORT_NAME_MAX = 60;

/**
 * What a run's card calls the report: its topic's name, else its input. An input that is a link says
 * nothing of what was found, so the report's brief names it by its first sentence when it has one.
 */
export function reportName(
  run: Pick<ResearchRunDto, 'input' | 'brief'>,
  label: string | null,
): string {
  if (label !== null) return label;
  const input = run.input.replace(/\s+/g, ' ').trim();
  if (!/^https?:\/\//i.test(input)) return input;
  const sentence =
    (run.brief ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .split(/(?<=[.!?])\s/)[0] ?? '';
  return sentence === '' ? input : clipText(sentence, REPORT_NAME_MAX);
}

/** What a run's notice needs of the Inbox: it reads no answer back. */
export interface RunNoticeInbox {
  flag(input: Parameters<InboxService['flag']>[0]): unknown;
  notice: InboxService['notice'];
}

export interface RunNoticeOptions {
  /** The topic's name, which names a topic's reports in place of their input. */
  readonly label: string | null;
  /** The builder asked for a card for every report, so a quiet one is a card too. */
  readonly everyReport: boolean;
}

export function postRunNotice(
  inbox: RunNoticeInbox,
  projectId: ProjectId,
  run: ResearchRunDto,
  options: RunNoticeOptions = { label: null, everyReport: false },
): void {
  const named = reportName(run, options.label);
  const opens = { to: 'radar_report', runId: run.id, label: 'Read Report' };
  if (run.state === ResearchRunState.Failed) {
    inbox.flag({
      projectId,
      workstreamId: null,
      tier: CardTier.Ask,
      urgency: Urgency.Normal,
      closesWhen: { by: 'withdrawn', when: 'the builder has read why the run failed' },
      decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
      title: `Radar run failed: ${run.error ?? 'it ended without a report'}`,
      body: `The run for "${named.slice(0, 100)}" did not file a report.`,
      detail: { [CARD_OPENS]: { ...opens, label: 'Open run' } },
      foldKey: foldKeyOf(run),
    });
    return;
  }
  if (run.openActTry === 0 && !options.everyReport) {
    inbox.notice({
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: foldKeyOf(run),
      tone: 'info',
      line: 'Radar: nothing to act on',
      body: run.brief ?? '',
    });
    return;
  }
  const title = named.slice(0, REPORT_NAME_MAX);
  inbox.flag({
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: { by: 'withdrawn', when: 'the builder has acted on every finding of the report' },
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    title: `Report ready: ${title}`,
    body: briefAfter(run.brief ?? '', title),
    detail: { [CARD_OPENS]: { ...opens, counts: reportCounts(run) } },
    foldKey: foldKeyOf(run),
  });
}

/** The brief without its first sentence when the title already says it, so the card says it once. */
function briefAfter(brief: string, title: string): string {
  const text = brief.trim();
  const first = text.split(/(?<=[.!?])\s/)[0] ?? '';
  return first.replace(/\s+/g, ' ') === title ? text.slice(first.length).trimStart() : text;
}

/** What a report holds to act on and to try, counting only what is still open. */
function reportCounts(run: Pick<ResearchRunDto, 'openAct' | 'openTry'>): string {
  const act = `${String(run.openAct)} to act on`;
  const tryOut = `${String(run.openTry)} to try`;
  if (run.openAct === 0) return tryOut;
  return run.openTry === 0 ? act : `${act}, ${tryOut}`;
}

type FindRunCard = (
  foldKey: string,
) => { readonly id: Parameters<InboxService['resolve']>[0] } | undefined;

/** Closes a run's card, whatever is left open in its report. */
export function closeRunCard(
  inbox: Pick<InboxService, 'resolve'>,
  findCard: FindRunCard,
  run: ResearchRunDto,
  reason: string,
): void {
  const card = findCard(foldKeyOf(run));
  if (card !== undefined) inbox.resolve(card.id, reason);
}

/** Closes a run's card once nothing in its report is left open. */
export function clearRunCard(
  inbox: Pick<InboxService, 'resolve'>,
  findCard: FindRunCard,
  run: ResearchRunDto,
): void {
  if (run.openActTry > 0) return;
  closeRunCard(inbox, findCard, run, 'Every finding of the report has been acted on');
}
