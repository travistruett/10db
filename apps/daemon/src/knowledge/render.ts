import { McpToolName, WorkStage, type KnowledgeScope, type KnowledgeTags } from '@10db/contracts';

interface Cited {
  readonly id: string;
  readonly scope: KnowledgeScope;
  readonly area: string | null;
  readonly tags: KnowledgeTags;
}

export interface RenderedPrinciple extends Cited {
  readonly topicKey: string;
  readonly statement: string;
}

export interface RenderedDecision extends Cited {
  readonly question: string;
  readonly choice: string;
  readonly rationale: string;
}

/** Agent-written text is data: one line, so a statement can't start a line of the prompt's own. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Where a record applies, as an agent cites it: `you`, `project` or `area:<name>`. */
const scopeLabel = (r: Cited): string => (r.scope === 'area' ? `area:${r.area ?? ''}` : r.scope);

const STAGE_WORDS: Readonly<Record<WorkStage, string>> = {
  [WorkStage.Planning]: 'when planning',
  [WorkStage.Building]: 'when building',
  [WorkStage.Reviewing]: 'when reviewing',
  [WorkStage.OutsideTasks]: 'outside tasks',
};

/**
 * What a tagged record is for, so a session can tell whether one it was given on a guess applies:
 * `only in apps/desktop, for ui work, when reviewing`.
 */
function meantFor({ parts, kinds, stages }: KnowledgeTags): string[] {
  return [
    ...(parts.length > 0 ? [`only in ${parts.map(oneLine).join(' or ')}`] : []),
    ...(kinds.length > 0 ? [`for ${kinds.map(oneLine).join(' or ')} work`] : []),
    ...(stages.length > 0 ? [stages.map((stage) => STAGE_WORDS[stage]).join(' or ')] : []),
  ];
}

/** A principle's words, with what it is meant for when it is tagged. */
export function ruleWords(p: { readonly statement: string; readonly tags: KnowledgeTags }): string {
  const meant = meantFor(p.tags).join(', ');
  return meant === '' ? p.statement : `${p.statement} (${meant})`;
}

const cite = (r: Cited): string => `{${[r.id, scopeLabel(r), ...meantFor(r.tags)].join(', ')}}`;

/** One policy or heuristic as a bullet an agent can cite by its key and id. */
export const principleBullet = (p: RenderedPrinciple): string =>
  `- [${oneLine(p.topicKey)}] ${oneLine(p.statement)} ${cite(p)}`;

/**
 * A principle as the builder's own sessions read it: one line, with what it is meant for. A card that asks the builder
 * to allow such a rule quotes this line, so nothing reaches those sessions that the card didn't show.
 */
export const ruleLine = (p: Pick<RenderedPrinciple, 'statement' | 'tags'>): string =>
  oneLine(ruleWords(p));

/** One policy or heuristic as a bullet with no reference, for a reader that looks a record up when it needs its id. */
export const ruleBullet = (p: RenderedPrinciple): string => `- ${ruleLine(p)}`;

/** One decision as a bullet an agent can cite by its id. */
export const decisionBullet = (d: RenderedDecision): string =>
  `- ${oneLine(d.question)} -> ${oneLine(d.choice)} (${oneLine(d.rationale)}) ${cite(d)}`;

/**
 * The policies, then the heuristics, as the text a session reads (spec §9). The briefing and the Plan
 * sessions' principles brief both use it, so every session reads a rule the same way.
 */
export function renderRules(rules: {
  readonly policies: readonly RenderedPrinciple[];
  readonly heuristics: readonly RenderedPrinciple[];
}): string[] {
  const tagged = [...rules.policies, ...rules.heuristics].some((p) => meantFor(p.tags).length > 0);
  return [
    ...(tagged
      ? ['One that says "only in", "for" or "when" in its braces holds only for that work.']
      : []),
    ...(rules.policies.length > 0
      ? ['Policies (you must follow these):', ...rules.policies.map(principleBullet)]
      : []),
    ...(rules.heuristics.length > 0
      ? ['Heuristics (prefer these):', ...rules.heuristics.map(principleBullet)]
      : []),
  ];
}

/** The decisions that apply to the task, as the text a session reads. */
export function renderDecisions(decisions: readonly RenderedDecision[]): string[] {
  return decisions.length > 0 ? ['Recorded decisions:', ...decisions.map(decisionBullet)] : [];
}

/**
 * What did not fit, so nothing is dropped in silence: each policy by its topic, since a session must
 * follow it and can't look up a rule it doesn't know exists, the closest decisions by their questions,
 * and how many more there are. `tool` is the search the session has.
 */
export function renderLeftOut(
  leftOut: {
    readonly policies: readonly { readonly topicKey: string }[];
    readonly decisions: readonly { readonly question: string }[];
  },
  dropped: { readonly heuristics: number; readonly decisions: number },
  tool: string,
): string[] {
  const more = [
    ...(dropped.heuristics > 0 ? [`${String(dropped.heuristics)} heuristics`] : []),
    ...(dropped.decisions > leftOut.decisions.length
      ? [`${String(dropped.decisions - leftOut.decisions.length)} more decisions`]
      : []),
  ];
  return [
    ...(leftOut.policies.length > 0
      ? [
          `Policies that did not fit here, by topic: ${leftOut.policies.map((p) => oneLine(p.topicKey)).join(', ')}. You must follow these too: before work one could cover, call ${tool} with its topic.`,
        ]
      : []),
    ...(leftOut.decisions.length > 0
      ? [
          `Decisions close to this task that did not fit; call ${tool} with a question's words for its choice:`,
          ...leftOut.decisions.map((d) => `- ${oneLine(d.question)}`),
        ]
      : []),
    ...(more.length > 0 ? [`Also left out: ${more.join(' and ')}; call ${tool} for them.`] : []),
  ];
}

/**
 * The decisions that apply to the task by their questions only, with where to read each one's choice
 * and rationale: an indexed brief names a decision and the lane looks it up when it needs it.
 */
export function renderDecisionIndex(decisions: readonly RenderedDecision[]): string[] {
  return decisions.length > 0
    ? [
        'Recorded decisions:',
        ...decisions.map((d) => `- ${oneLine(d.question)} ${cite(d)}`),
        `Call ${McpToolName.FindKnowledge} with a question's words for its choice and rationale.`,
      ]
    : [];
}
