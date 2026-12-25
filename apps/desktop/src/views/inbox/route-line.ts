import {
  contactIn,
  InboxKind,
  QuestionCategory,
  RoutedBy,
  SendState,
  type InboxItemDto,
  type PersonDto,
  type ProjectSlackDto,
} from '@10db/contracts';

/** What the card shows for a question that may go to someone else. */
export const StakeholderMode = {
  /** Not a stakeholder card as far as the screen goes: today's card. */
  None: 'none',
  /** A question nobody was asked about; it offers Ask Someone. */
  Unrouted: 'unrouted',
  /** Triage is still choosing who answers. */
  Pending: 'pending',
  /** A drafted message waits for the builder's Send. */
  Draft: 'draft',
  /** A send that failed; Send tries again to the same people. */
  Failed: 'failed',
  /** Routed to people who are not in Slack: the builder copies the message to them. */
  Copy: 'copy',
} as const;
export type StakeholderMode = (typeof StakeholderMode)[keyof typeof StakeholderMode];

/** The people a card is routed to, other than the builder, in routing order. */
export function recipientsOf(item: InboxItemDto, people: readonly PersonDto[]): PersonDto[] {
  return item.assignees.flatMap((handle) => {
    const person = people.find((p) => p.handle === handle && !p.isBuilder);
    return person === undefined ? [] : [person];
  });
}

/**
 * The people the builder asked and passes the message to, from the card's `copyFor`: none once a message
 * was sent, or once 10db can reach one of them in the project's Slack workspace.
 */
export function askedToCopy(
  item: InboxItemDto,
  people: readonly PersonDto[],
  teamId: string | null,
): PersonDto[] {
  if (item.send !== null) return [];
  const asked = item.copyFor.flatMap((handle) => {
    const person = people.find((p) => p.handle === handle);
    return person === undefined ? [] : [person];
  });
  return asked.every((p) => contactIn(p, teamId) === null) ? asked : [];
}

/** Who the builder copies the message to: the people they asked, else the people the card is routed to. */
export function copyRecipients(
  item: InboxItemDto,
  people: readonly PersonDto[],
  teamId: string | null,
): PersonDto[] {
  const asked = askedToCopy(item, people, teamId);
  return asked.length > 0 ? asked : recipientsOf(item, people);
}

/**
 * What the builder sees for a question, given the project's Slack workspace (`null` for Off): a person
 * with no contact in it is one the builder passes the message to.
 */
export function stakeholderMode(
  item: InboxItemDto,
  people: readonly PersonDto[],
  teamId: string | null,
): StakeholderMode {
  if (item.kind !== InboxKind.Question) return StakeholderMode.None;
  if (item.routedBy === RoutedBy.TriagePending) return StakeholderMode.Pending;
  if (item.send?.state === SendState.Draft) return StakeholderMode.Draft;
  if (item.send?.state === SendState.Failed) return StakeholderMode.Failed;
  // Sending, sent or answered: its row at the end of Decisions, or Resolved, shows it, not this card.
  if (item.send !== null && item.send.state !== SendState.Closed) return StakeholderMode.None;
  if (askedToCopy(item, people, teamId).length > 0) return StakeholderMode.Copy;
  const recipients = recipientsOf(item, people);
  if (recipients.length === 0) return StakeholderMode.Unrouted;
  return recipients.every((p) => contactIn(p, teamId) === null)
    ? StakeholderMode.Copy
    : StakeholderMode.Unrouted;
}

/** A person as the pickers list them: whether 10db can message them through this project's workspace. */
export function reachLabel(person: PersonDto, slack: ProjectSlackDto | undefined): string {
  if (person.slack.length === 0) return `${person.name} · not on Slack`;
  if (slack === undefined) return `${person.name} · Slack`;
  if (slack.teamId === null) return `${person.name} · Slack is off for this project`;
  if (contactIn(person, slack.teamId) === null)
    return `${person.name} · not in ${slack.teamName === null ? "this project's Slack" : `${slack.teamName}'s Slack`}`;
  return `${person.name} · Slack`;
}

/** Why 10db can't message someone for this project, as "isn't on Slack" or "isn't in Acme's Slack". */
export function copyReason(person: PersonDto, slack: ProjectSlackDto | undefined): string {
  if (person.slack.length === 0) return "isn't on Slack";
  if (slack?.teamId === null) return "can't be messaged: Slack is off for this project";
  const name = slack?.teamName ?? null;
  return name === null ? "isn't in this project's Slack" : `isn't in ${name}'s Slack`;
}

/** "Mark", "Mark and Ana", "Mark, Ana and Lee". */
export function joinNames(names: readonly string[]): string {
  const last = names.at(-1);
  if (last === undefined) return '';
  return names.length === 1 ? last : `${names.slice(0, -1).join(', ')} and ${last}`;
}

const CATEGORY_WORDS: Readonly<Record<QuestionCategory, string>> = {
  [QuestionCategory.Product]: 'Product',
  [QuestionCategory.Design]: 'Design',
  [QuestionCategory.Engineering]: 'Engineering',
  [QuestionCategory.Business]: 'Business',
  [QuestionCategory.Access]: 'Access',
  [QuestionCategory.Other]: 'Other',
};

export function categoryWord(category: string): string {
  const found = Object.values(QuestionCategory).find((c) => c === category);
  return found === undefined ? category : CATEGORY_WORDS[found];
}

/** Why this person: the kind of question, who it goes to, and who chose them when it was not a rule. */
export function routeLine(
  item: InboxItemDto,
  people: readonly PersonDto[],
  /** Recipients the card itself does not name, such as people not in Slack. */
  named?: readonly PersonDto[],
): { readonly text: string; readonly pending: boolean } {
  if (item.routedBy === RoutedBy.TriagePending)
    return { text: 'Finding who answers…', pending: true };
  const names = (named ?? recipientsOf(item, people)).map((p) => p.name);
  const who = joinNames(names.length > 0 ? names : item.assignees);
  // Named recipients come from the send, not the card, so who chose them is not the card's to say.
  const by =
    named !== undefined
      ? ''
      : item.routedBy === RoutedBy.Judge
        ? ' · chosen by Jev'
        : item.routedBy === RoutedBy.Builder
          ? ' · chosen by you'
          : '';
  return { text: `${categoryWord(item.category)} question → ${who}${by}`, pending: false };
}
