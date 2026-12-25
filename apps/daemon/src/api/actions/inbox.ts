import {
  ActivityPageQuery,
  AskSomeoneInput,
  InboxAnswer,
  InboxPageQuery,
  RuleStatsQuery,
  SendInput,
  StakeholderReplyInput,
  UpdateFixInput,
  UpdatesReadInput,
} from '@10db/contracts';
import { EventsQuery, InboxComposeQuery, InboxListQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

/** What the card that asks about a repo's MCP server keeps out of an agent's answer. */
const CARD_CONFIG =
  'the config of a repo MCP server, and the keys in a hook, that a card asks about';

export const INBOX_ACTIONS = {
  'GET /inbox': {
    name: 'inbox.list',
    says: "List the Inbox's cards, by state if you name some",
    who: Who.Agent,
    trims: CARD_CONFIG,
    query: InboxListQuery,
  },
  'GET /inbox/page': {
    name: 'inbox.list-page',
    says: "List the Inbox's cards a page at a time, filtered and sorted",
    who: Who.Agent,
    trims: CARD_CONFIG,
    query: InboxPageQuery,
  },
  'GET /inbox/:id/context': {
    name: 'inbox.get-context',
    says: 'Get the last messages behind an Inbox card',
    who: Who.Agent,
  },
  'GET /inbox/:id/discussion': {
    name: 'inbox.get-discussion',
    says: 'Get the session where an Inbox card is discussed',
    who: Who.Agent,
  },
  'POST /inbox/:id/discuss': {
    name: 'inbox.discuss',
    says: 'Open a session to discuss an Inbox card, or find the one there is',
    did: 'opened a session to discuss an Inbox card',
    who: Who.Agent,
  },
  'POST /inbox/:id/answer': {
    name: 'inbox.answer',
    says: 'Answer an Inbox card',
    quiet: true,
    who: Who.Partly,
    yours: 'an answer that a session with Full access waits for',
    trims: CARD_CONFIG,
    body: { kind: 'json', schema: InboxAnswer },
  },
  'GET /inbox/:id/compose': {
    name: 'inbox.get-draft-message',
    says: 'See the message a card would send to people',
    who: Who.Agent,
    trims: CARD_CONFIG,
    query: InboxComposeQuery,
  },
  'POST /inbox/:id/send': {
    name: 'inbox.send-question',
    says: "Send a card's question to people in Slack",
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: SendInput },
  },
  'POST /inbox/:id/ask': {
    name: 'inbox.ask-someone',
    says: 'Ask someone else to answer a card',
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: AskSomeoneInput },
  },
  'POST /inbox/:id/stakeholder-reply': {
    name: 'inbox.reply-in-slack',
    says: "Reply to someone's question in its Slack thread",
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: StakeholderReplyInput },
  },
  'POST /inbox/:id/take-back': {
    name: 'inbox.take-back',
    says: 'Take back a question sent to someone, so it waits in the Inbox again',
    did: 'took back a question sent to someone, so it waits in the Inbox again',
    who: Who.Agent,
    trims: CARD_CONFIG,
  },
  'POST /inbox/:id/keep-waiting': {
    name: 'inbox.keep-waiting',
    says: "Go on waiting for someone's answer to a card",
    did: "chose to go on waiting for someone's answer to a card",
    who: Who.Agent,
    trims: CARD_CONFIG,
  },
  'GET /updates': {
    name: 'inbox.list-updates',
    says: 'List the news in the Inbox that needs no answer',
    who: Who.Agent,
  },
  'POST /updates/read': {
    name: 'inbox.mark-updates-read',
    says: "Mark the Inbox's updates read or unread",
    who: Who.Window,
    body: { kind: 'json', schema: UpdatesReadInput },
  },
  'POST /updates/fix': {
    name: 'inbox.file-fix',
    says: 'File a task to fix what a run changed in a watched file',
    did: 'filed a task to fix what a run changed in a watched file',
    who: Who.Agent,
    body: { kind: 'json', schema: UpdateFixInput },
  },
  'GET /activity/page': {
    name: 'inbox.list-activity',
    says: 'List what happened, newest first, a page at a time',
    who: Who.Agent,
    query: ActivityPageQuery,
  },
  'GET /activity/attention': {
    name: 'inbox.get-activity-dot',
    says: 'See whether Activity has something new',
    who: Who.Agent,
  },
  'POST /activity/seen': {
    name: 'inbox.mark-activity-seen',
    says: 'Clear the dot on Activity',
    who: Who.Window,
  },
  'POST /activity/:seq/undo': {
    name: 'inbox.undo-activity',
    says: 'Undo what a line in Activity reports',
    who: Who.Partly,
    quiet: true,
    yours:
      'an undo that puts work back on an account billed by use, or a setting back to a looser limit',
  },
  'PUT /activity/:seq/ask-next-time': {
    name: 'inbox.ask-next-time',
    says: 'Have 10db ask next time, instead of deciding by itself',
    did: 'had 10db ask next time, instead of deciding by itself',
    who: Who.Agent,
  },
  'DELETE /activity/:seq/ask-next-time': {
    name: 'inbox.decide-next-time',
    says: 'Let 10db decide by itself again next time',
    who: Who.Builder,
    because: Because.Limit,
  },
  'GET /rules/stats': {
    name: 'inbox.get-rule-stats',
    says: "See what each of 10db's rules decided in the last 30 days",
    who: Who.Agent,
    query: RuleStatsQuery,
  },
  'GET /events': {
    name: 'inbox.list-events',
    says: "List 10db's events after a point in the log",
    who: Who.Agent,
    query: EventsQuery,
  },
  'GET /events/head': {
    name: 'inbox.get-newest-event',
    says: 'Get the number of the newest event',
    who: Who.Agent,
  },
} as const satisfies Actions;
