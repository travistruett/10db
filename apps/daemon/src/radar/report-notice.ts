import {
  BuilderOwns,
  CARD_OPENS,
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
/** What a run's notice needs of the Inbox: it reads no answer back. */
export interface RunNoticeInbox {
  flag(input: Parameters<InboxService['flag']>[0]): unknown;
  notice: InboxService['notice'];
}

export function postRunNotice(
  inbox: RunNoticeInbox,
  projectId: ProjectId,
  run: ResearchRunDto,
): void {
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
      body: `The run for "${run.input.replace(/\s+/g, ' ').trim().slice(0, 100)}" did not file a report.`,
      detail: { [CARD_OPENS]: { ...opens, label: 'Open run' } },
      foldKey: foldKeyOf(run),
    });
    return;
  }
  if (run.openActTry === 0) {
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
  inbox.flag({
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: { by: 'withdrawn', when: 'the builder has acted on every finding of the report' },
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    title: `Report ready: ${run.input.replace(/\s+/g, ' ').trim().slice(0, 60)}`,
    body: [reportCounts(run), run.brief ?? ''].filter((part) => part !== '').join('\n\n'),
    detail: { [CARD_OPENS]: opens },
    foldKey: foldKeyOf(run),
  });
}

/** What a report holds to act on and to try, counting only what is still open. */
function reportCounts(run: Pick<ResearchRunDto, 'openAct' | 'openTry'>): string {
  const act = `${String(run.openAct)} to act on`;
  const tryOut = `${String(run.openTry)} to try`;
  if (run.openAct === 0) return tryOut;
  return run.openTry === 0 ? act : `${act}, ${tryOut}`;
}

/** Closes a run's card once nothing in its report is left open. */
export function clearRunCard(
  inbox: Pick<InboxService, 'resolve'>,
  findCard: (
    foldKey: string,
  ) => { readonly id: Parameters<InboxService['resolve']>[0] } | undefined,
  run: ResearchRunDto,
): void {
  if (run.openActTry > 0) return;
  const card = findCard(foldKeyOf(run));
  if (card !== undefined) inbox.resolve(card.id, 'Every finding of the report has been acted on');
}
