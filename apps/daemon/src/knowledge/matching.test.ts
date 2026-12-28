import { KnowledgeScope, NO_TAGS, WorkStage, type KnowledgeTags } from '@10db/contracts';
import { expect, it } from 'vitest';
import { Fit, fitOf, UNKNOWN_WORK, type Work } from './matching';

const web: Partial<KnowledgeTags> = { parts: ['apps/web'] };
const ui: Partial<KnowledgeTags> = { kinds: ['ui'] };
const review: Partial<KnowledgeTags> = { stages: [WorkStage.Reviewing] };

const building: Partial<Work> = { places: ['apps/api'], stages: [WorkStage.Building] };
const reviewed: Partial<Work> = {
  places: ['apps/api/main.ts'],
  settled: true,
  stages: [WorkStage.Reviewing],
};

it.each<[string, Partial<KnowledgeTags>, Partial<Work>, Fit]>([
  ['no tags, nothing known', {}, {}, Fit.Sure],
  ['a part, nothing known', web, {}, Fit.Unsure],
  ['a part, a place in it', web, { places: ['apps/web/src'] }, Fit.Sure],
  ['a part, a place around it', web, { places: ['apps'] }, Fit.Unsure],
  [
    'a part, a place whose name only starts the same',
    web,
    { places: ['apps/web-old'] },
    Fit.Unsure,
  ],
  ['a part, a task that starts elsewhere', web, building, Fit.Unsure],
  ['a part, a task that names it', web, { ...building, text: 'Fix the Web header' }, Fit.Sure],
  ['a part, a word that only holds its name', web, { ...building, text: 'Webhooks' }, Fit.Unsure],
  ['a part, a finished change elsewhere', web, reviewed, Fit.No],
  [
    'a part, a finished change that took its folder',
    web,
    { ...reviewed, places: ['apps'] },
    Fit.Unsure,
  ],
  ['either of two parts', { parts: ['apps/web', 'apps/api'] }, reviewed, Fit.Sure],
  ['a kind, a task of it', ui, { kinds: ['schema', 'ui'] }, Fit.Sure],
  ['a kind, a task of another', ui, { kinds: ['schema'] }, Fit.Unsure],
  ['a stage, at it', review, reviewed, Fit.Sure],
  ['a stage, at another', review, building, Fit.No],
  ['a stage, in a conversation', review, {}, Fit.Unsure],
  [
    'a part and a stage, one of them wrong',
    { ...web, ...review },
    { ...building, places: ['apps/web'] },
    Fit.No,
  ],
])('%s', (_, tags, work, fit) => {
  const record = { scope: KnowledgeScope.Project, area: null, tags: { ...NO_TAGS, ...tags } };
  expect(fitOf(record, { ...UNKNOWN_WORK, ...work })).toBe(fit);
});
