import { clipText, ResearchRunState, type ProjectId, type ResearchRunDto } from '@10db/contracts';
import { CardTier, type InboxService } from '../inbox';

/** The key of a run's notice, and the fold key of the card it was before it became a notice. */
const foldKeyOf = (run: Pick<ResearchRunDto, 'id'>): string => `radar-report:${run.id}`;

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
  notice: InboxService['notice'];
}

export interface RunNoticeOptions {
  /** The topic's name, which names a topic's reports in place of their input. */
  readonly label: string | null;
  /** The builder asked to hear of every report, so a quiet one is told as "Report ready" too. */
  readonly everyReport: boolean;
}

/**
 * Tells the builder a run ended, as an Activity notice that asks nothing: a failed run, a report with
 * nothing open to act on or try, and a report with something open each get a line.
 */
export function postRunNotice(
  inbox: RunNoticeInbox,
  projectId: ProjectId,
  run: ResearchRunDto,
  options: RunNoticeOptions = { label: null, everyReport: false },
): void {
  const named = reportName(run, options.label);
  if (run.state === ResearchRunState.Failed) {
    // Nothing waits on the builder: the run is over and Radar lists it with its reason.
    inbox.notice({
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: foldKeyOf(run),
      tone: 'warning',
      line: `Radar run failed: ${run.error ?? 'it ended without a report'}`,
      body: `The run for "${named.slice(0, 100)}" did not file a report.`,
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
  inbox.notice({
    tier: CardTier.Notice,
    projectId,
    taskId: null,
    key: foldKeyOf(run),
    tone: 'info',
    line: `Report ready: ${title}`,
    body: [reportCounts(run), briefAfter(run.brief ?? '', title)].filter(Boolean).join('\n\n'),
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
