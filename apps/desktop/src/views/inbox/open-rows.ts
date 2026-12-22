import {
  InboxListState,
  isAssumedQuestion,
  RoutedBy,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import { useInboxRows, type InboxList } from '../../daemon/inbox-queries';
import { useSlackStatus } from '../../daemon/people';
import { useSystemCheck } from '../../daemon/queries';
import { inboxRowOf, OpenRowKind, systemRow, type OpenRow } from './inbox-row-item';
import { useInOpenChat } from './open-chat-cards';
import { systemCards } from './system-cards';

/**
 * Open's rows, in its order: 10db's own cards, then the daemon's rows, less those a chat open in a tab shows.
 * The Inbox and Factory both read this, so what needs the builder is one list wherever it is drawn.
 */
export function useOpenRows(list: InboxList) {
  const page = useInboxRows(list);
  const inOpenChat = useInOpenChat();
  const slack = useSlackStatus();
  const systemChecks = systemCards(useSystemCheck().data, slack.data);
  // 10db's own cards are not in the daemon's list, so a search or a kind would otherwise leave them showing.
  const ownCards = list.q === undefined && list.kind === undefined ? systemChecks : [];
  const rows: OpenRow[] = [
    ...ownCards.map(systemRow),
    ...page.rows.filter((row) => !row.items.every(inOpenChat)).map(inboxRowOf),
  ];
  return { rows, page };
}

/** What the builder has to decide: the rows the Inbox's badge counts. */
export interface Decisions {
  /** Open's rows, less the questions a lane already went ahead on and the cards triage has yet to place. */
  readonly rows: readonly OpenRow[];
  /** The runs with a card that asks, so one is told apart from a run that asks nothing. */
  readonly runs: ReadonlySet<WorkstreamId>;
}

/** What waits on the builder now, in every project or in one. */
export function useDecisions(project: ProjectId | null): Decisions {
  const { rows } = useOpenRows({
    state: InboxListState.Open,
    ...(project === null ? {} : { project }),
  });
  const decisions = rows.filter(
    (row) => row.kind === OpenRowKind.System || !isAssumedQuestion(row.row.items[0]),
  );
  return {
    rows: decisions.filter(
      (row) =>
        row.kind === OpenRowKind.System ||
        row.row.items.some((item) => item.routedBy !== RoutedBy.TriagePending),
    ),
    runs: new Set(
      decisions.flatMap((row) =>
        row.kind === OpenRowKind.System
          ? []
          : row.row.items.flatMap((item) => item.targets.map((target) => target.workstreamId)),
      ),
    ),
  };
}
