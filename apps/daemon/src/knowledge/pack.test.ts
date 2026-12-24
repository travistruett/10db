import {
  DecisionId,
  KnowledgeScope,
  NO_TAGS,
  PrincipleId,
  PrincipleKind,
  WorkStage,
} from '@10db/contracts';
import { expect, it } from 'vitest';
import { UNKNOWN_WORK } from './matching';
import { decisionTokens, packKnowledge, principleTokens, type PackPrinciple } from './pack';

const uuid = (n: number): string => `0197a3a0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const rule = (n: number, topicKey: string, over: Partial<PackPrinciple> = {}): PackPrinciple => ({
  id: PrincipleId.parse(`pri_${uuid(n)}`),
  statement: `The ${topicKey} rule`,
  kind: PrincipleKind.Policy,
  topicKey,
  scope: KnowledgeScope.Project,
  area: null,
  tags: NO_TAGS,
  ...over,
});

it('keeps the rules that match the task when they do not all fit, and names each one left out', () => {
  const first = rule(1, 'aaa.first-by-name');
  const newer = rule(2, 'bbb.unrelated');
  const matches = rule(3, 'zzz.matches-the-task', { scope: KnowledgeScope.You });
  const area = rule(4, 'yyy.of-the-area', { scope: KnowledgeScope.Area, area: 'ui' });
  const all = [first, newer, matches, area];
  const decision = {
    id: DecisionId.parse(`dec_${uuid(5)}`),
    question: 'Which picker?',
    choice: 'A tree',
    rationale: 'It drills down',
    scope: KnowledgeScope.Project,
    area: null,
    tags: NO_TAGS,
  };
  const packed = (principles: readonly PackPrinciple[]) =>
    packKnowledge({
      work: { ...UNKNOWN_WORK, areas: ['ui'] },
      principles,
      rankedPrinciples: [matches.id],
      decisions: [decision],
      ranked: [decision.id],
      budgetTokens: principleTokens(area) + principleTokens(matches) + 1,
    });
  const pack = packed(all);
  expect(pack.policies.map((p) => p.topicKey)).toEqual([area.topicKey, matches.topicKey]);
  expect(pack.leftOut.policies.map((p) => p.topicKey)).toEqual([newer.topicKey, first.topicKey]);
  expect(pack.leftOut.decisions).toEqual([decision]);
  expect(pack.dropped).toEqual({ policies: 2, heuristics: 0, decisions: 1 });
  expect(packed(all.toReversed())).toEqual(pack);
});

it('takes what surely applies, then a decision, then what might, and leaves out what is for other work', () => {
  const everywhere = rule(1, 'code.comments');
  const here = rule(2, 'ui.tables', { tags: { ...NO_TAGS, parts: ['apps/web'] } });
  const perhaps = rule(3, 'db.migrations', { tags: { ...NO_TAGS, parts: ['packages/db'] } });
  const later = rule(4, 'review.tone', { tags: { ...NO_TAGS, stages: [WorkStage.Reviewing] } });
  const mine = rule(5, 'db.migrations', { scope: KnowledgeScope.You });
  const decision = {
    id: DecisionId.parse(`dec_${uuid(6)}`),
    question: 'Which table?',
    choice: 'Dense',
    rationale: 'More rows',
    scope: KnowledgeScope.Project,
    area: null,
    tags: NO_TAGS,
  };
  const packed = (budgetTokens: number) =>
    packKnowledge({
      work: { ...UNKNOWN_WORK, places: ['apps/web/src'], stages: [WorkStage.Building] },
      principles: [everywhere, here, perhaps, later, mine],
      rankedPrinciples: [],
      decisions: [decision],
      ranked: [],
      budgetTokens,
    });
  const sure = [here, everywhere, mine];
  const room = sure.reduce((sum, p) => sum + principleTokens(p), decisionTokens(decision));
  expect(packed(room)).toMatchObject({ policies: sure, decisions: [decision] });
  expect(packed(room).leftOut.policies).toEqual([perhaps]);
  expect(packed(room * 2).policies).toEqual([...sure, perhaps]);
});
