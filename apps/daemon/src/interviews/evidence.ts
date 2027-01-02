import {
  AssumptionOutcome,
  clipText,
  BasisKind,
  KnowledgeItemKind,
  KnowledgeScope,
  partsRelate,
  type AssumptionDto,
  type InterviewEvidence,
  type ProjectId,
  type ProjectPart,
} from '@10db/contracts';
import { latestAssumptions, listDecisions, listPrinciples, type DbReader } from '@10db/db';

/** The most of each kind a question to the model lists, newest or busiest first. */
const MOST_ASKED = 60;
const MOST_CHOSEN = 60;
const MOST_SAID = 90;
const MOST_BUSY = 24;
const TEXT_MAX = 420;

/** A part that fewer of the recent changes than this touched says nothing about where the work is. */
const BUSY_SHARE = 0.04;

/** A part with this many records is one the builder has settled, however busy it is. */
const SETTLED_RECORDS = 3;

const oneLine = (text: string): string =>
  clipText(text.replace(/[\p{Cc}\s]+/gu, ' ').trim(), TEXT_MAX);

const day = (iso: string): string => iso.slice(0, 10);

/** How an agent's question ended, in words that follow it. */
function ending({ outcome, assumed, answer }: AssumptionDto): string {
  const guess = assumed === null ? '' : ` It went ahead with “${oneLine(assumed)}”.`;
  switch (outcome) {
    case AssumptionOutcome.Open:
    case AssumptionOutcome.Unanswered:
      return `Nobody answered.${guess}`;
    case AssumptionOutcome.Kept:
      return `You kept its guess, “${oneLine(assumed ?? answer ?? '')}”.`;
    case AssumptionOutcome.Overridden:
    case AssumptionOutcome.OverriddenTold:
    case AssumptionOutcome.Answered:
    case AssumptionOutcome.Delivered:
      return answer === null ? guess.trim() : `You answered “${oneLine(answer)}”.`;
  }
}

/**
 * What the builder has said, what agents asked, and what they chose on their own. A record of every project is named
 * without its id: an interview about one project can't replace it.
 */
export function recordedEvidence(db: DbReader, projectId: ProjectId): InterviewEvidence[] {
  const principles = listPrinciples(db, { projectId }).map((p): InterviewEvidence => ({
    kind: BasisKind.Said,
    text: `${oneLine(p.statement)}${p.scope === KnowledgeScope.You ? ' (in every project)' : ''}`,
    record: p.scope === KnowledgeScope.You ? null : { kind: KnowledgeItemKind.Principle, id: p.id },
  }));
  const decisions = listDecisions(db, { projectId }).map((d): InterviewEvidence => ({
    kind: d.decidedBy.startsWith('agent') ? BasisKind.Chosen : BasisKind.Said,
    text: `${oneLine(d.question)} → ${oneLine(d.choice)}`,
    record: d.scope === KnowledgeScope.You ? null : { kind: KnowledgeItemKind.Decision, id: d.id },
  }));
  const asked = latestAssumptions(db, projectId, MOST_ASKED).map((a): InterviewEvidence => ({
    kind: BasisKind.Asked,
    text: `${day(a.createdAt)}: ${oneLine(a.question)} ${ending(a)}`.trim(),
    record: null,
  }));
  return [
    ...asked,
    ...principles.slice(0, MOST_SAID),
    ...decisions.filter((d) => d.kind === BasisKind.Said).slice(0, MOST_SAID),
    ...decisions.filter((d) => d.kind === BasisKind.Chosen).slice(0, MOST_CHOSEN),
  ];
}

/** Where the recent work was with little recorded about it; the parts with nothing lead. */
export function busyEvidence(
  parts: readonly ProjectPart[],
  recentChanges: number,
  /** The parts each current record is about. */
  recorded: readonly (readonly string[])[],
): InterviewEvidence[] {
  return parts
    .filter((p) => recentChanges > 0 && p.changes.length / recentChanges >= BUSY_SHARE)
    .map((p) => ({
      part: p,
      records: recorded.filter((named) => named.some((path) => partsRelate(path, p.path))).length,
    }))
    .filter(({ records }) => records < SETTLED_RECORDS)
    .toSorted(
      (a, b) =>
        Number(a.records > 0) - Number(b.records > 0) ||
        b.part.changes.length - a.part.changes.length,
    )
    .slice(0, MOST_BUSY)
    .map(({ part, records }) => ({
      kind: BasisKind.Busy,
      text: `${part.name} (${part.path}): ${String(part.changes.length)} of the last ${String(recentChanges)} changes, and ${
        records === 0
          ? 'nothing recorded about it'
          : `${String(records)} ${records === 1 ? 'record' : 'records'} about it`
      }.`,
      record: null,
    }));
}

/** What projects usually settle, for one with little of its own to go on. */
const USUAL_EVIDENCE: readonly InterviewEvidence[] = [
  'Who may see, change and delete what, and what someone without access is told.',
  'What happens to data when it is deleted: gone, hidden or kept for a while.',
  'What a screen says when it is empty, loading or has failed.',
  'How the product talks to people: tone, names for things, capitals and dates.',
  'Which components and styles a new screen must be built from.',
  'How phone-sized screens matter next to desktop ones.',
  'What an error says to the person, and what is only logged.',
  'When two people change the same thing, whose change wins.',
  'Which outside services may be used, and what data may never be sent to one.',
  'For features that use AI: which model, what one use may cost, and when a person checks the result.',
  'What must be tested, and what is not worth a test.',
  'When a new dependency is fine and when to write it here.',
].map((text) => ({
  kind: BasisKind.Usual,
  text: `Most projects settle: ${text}`,
  record: null,
}));

/** Fewer pieces than this that are still open, and a project is also shown what most projects settle. */
const LITTLE = 12;

/** What subjects are looked for in: the project's own evidence, and what most projects settle when it has little. */
export const evidenceToSearch = (own: readonly InterviewEvidence[]): InterviewEvidence[] =>
  own.filter((e) => e.kind !== BasisKind.Said).length < LITTLE
    ? [...own, ...USUAL_EVIDENCE]
    : [...own];

/** What questions can rest on: what was said, seen and counted, and the documents shown with it. */
export function evidenceToAsk(
  known: readonly InterviewEvidence[],
  docs: readonly { readonly path: string }[],
): InterviewEvidence[] {
  const all = [
    ...known,
    ...docs.map(({ path }) => ({ kind: BasisKind.Docs, text: path, record: null })),
  ];
  // A question that rests on nothing is dropped, and a project can have nothing yet.
  return all.length === 0 ? [...USUAL_EVIDENCE] : all;
}

/** `offered` as it is now: a record in it that was changed or withdrawn since is gone, or is the one in force. */
export function stillTrue(
  offered: readonly InterviewEvidence[],
  recorded: readonly InterviewEvidence[],
  /** The ids of every current record, the ones `recorded` leaves out included. */
  inForce: ReadonlySet<string>,
): InterviewEvidence[] {
  return offered.flatMap(
    (e) =>
      recorded.find((now) => now.text === e.text) ??
      (e.record === null || inForce.has(e.record.id) ? e : []),
  );
}
