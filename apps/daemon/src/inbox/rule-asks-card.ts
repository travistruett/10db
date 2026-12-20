import { DECISION_RULE_NAMES, type DecisionRule, type ProjectId } from '@10db/contracts';
import {
  getProject,
  markActivityAttention,
  RULE_UNDOS_TO_ASK,
  RULE_WINDOW_DAYS,
  type WriteContext,
} from '@10db/db';
import { CardTier } from './card-tier';
import { postNotice } from './notice';

/** The notice key's head for a project and rule: a rule asks once, until the builder lets it decide again. */
export const ruleAsksFoldKey = (projectId: ProjectId, rule: DecisionRule): string =>
  `rule-asks:${projectId}:${rule}`;

/** An undone decision, as the notice lists it. */
export interface UndoneLine {
  readonly line: string;
  readonly at: string;
}

/**
 * Says a rule now asks, in the write that switched it: the rule decided alone until the builder undid it
 * again, so its next decision is a card. The switch is a notice in Activity, not a card: the builder made it.
 */
export function postRuleAsksNotice(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly rule: DecisionRule;
    readonly undone: readonly UndoneLine[];
  },
): void {
  const { projectId, rule } = input;
  const project = getProject(ctx.tx, projectId);
  const lines = input.undone.map(({ line, at }) => `- ${line} (${at.slice(0, 10)})`);
  markActivityAttention(ctx);
  // A notice with no decision: Activity lists the switch, and the app refetches the dot when it is posted.
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId,
    taskId: null,
    key: `${ruleAsksFoldKey(projectId, rule)}:${ctx.now}`,
    tone: 'info',
    line: `${DECISION_RULE_NAMES[rule]} now asks you in ${project.name}`,
    body: [
      `You undid this rule's decision ${String(RULE_UNDOS_TO_ASK)} times in ${String(RULE_WINDOW_DAYS)} days, so its next one is a card.`,
      ...lines,
    ].join('\n'),
  });
}
