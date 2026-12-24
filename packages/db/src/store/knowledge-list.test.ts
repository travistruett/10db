import {
  KnowledgeListShelf,
  KnowledgeScope,
  PrincipleKind,
  PrincipleStatus,
  WorkStage,
  type KnowledgeTags,
  SourceKind,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { insertDecision } from './decisions';
import { insertSource } from './knowledge';
import { pageKnowledge } from './knowledge-list';
import type { Store } from './store';
import { insertPrinciple, supersedePrinciple } from './principles';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

function list(
  projectId: ProjectId,
  narrow: Partial<Parameters<typeof pageKnowledge>[1]>,
): string[] {
  return pageKnowledge(store.db, {
    projectId,
    ...narrow,
    decisions: true,
    principleKinds: [PrincipleKind.Policy],
    shelf: KnowledgeListShelf.Current,
    search: null,
    sort: null,
    page: 1,
    pageSize: 25,
  })
    .rows.map((row) => ('decision' in row ? row.decision.question : row.principle.statement))
    .sort();
}

it('lists the records of every scope and area asked for together', () => {
  const project = seedProject(store);
  const record = (question: string, scope: KnowledgeScope, area: string | null) =>
    store.write((ctx) =>
      insertDecision(ctx, {
        projectId: scope === KnowledgeScope.You ? null : project.id,
        question,
        choice: 'c',
        rationale: 'r',
        decidedBy: 'builder',
        scope,
        area,
        sourceId: insertSource(ctx, SourceKind.Daemon, {}),
      }),
    );
  record('you', KnowledgeScope.You, null);
  record('project', KnowledgeScope.Project, null);
  record('area a', KnowledgeScope.Area, 'a');
  record('area b', KnowledgeScope.Area, 'b');

  expect(list(project.id, {})).toEqual(['area a', 'area b', 'project', 'you']);
  expect(list(project.id, { scopes: [KnowledgeScope.Project], areas: ['a'] })).toEqual([
    'area a',
    'project',
  ]);
  // `area` among the scopes with no area named is every area's.
  expect(list(project.id, { scopes: [KnowledgeScope.Project, KnowledgeScope.Area] })).toEqual([
    'area a',
    'area b',
    'project',
  ]);
  expect(list(project.id, { areas: ['a', 'b'] })).toEqual(['area a', 'area b']);
  expect(list(project.id, { scopes: [KnowledgeScope.You, KnowledgeScope.Area] })).toEqual([
    'area a',
    'area b',
    'you',
  ]);
});

it('keeps a record’s tags through an edit and a restated key, and lists the records of a part', () => {
  const project = seedProject(store);
  const here = { scope: KnowledgeScope.Project, projectId: project.id };
  const desktop = { parts: ['apps/desktop/src'], kinds: ['ui'], stages: [WorkStage.Building] };
  const sourceId = store.write((ctx) => insertSource(ctx, SourceKind.Daemon, {})).value;
  const rest = {
    kind: PrincipleKind.Policy,
    sourceId,
    speaker: 'builder',
    confirmedBy: 'builder',
    sourceQuote: null,
    rationale: null,
    status: PrincipleStatus.Confirmed,
  };
  const state = (topicKey: string, statement: string, tags?: KnowledgeTags) =>
    store.write((ctx) => insertPrinciple(ctx, { ...rest, target: here, topicKey, statement, tags }))
      .value;

  state('ui.tables', 'first words', desktop);
  // An agent restates the rule by its key and names no tags.
  const restated = state('ui.tables', 'tables', undefined);
  expect(restated.tags).toEqual(desktop);
  const edit = (over: object) =>
    store.write((ctx) => supersedePrinciple(ctx, restated.id, { ...rest, ...over })).value;
  const everywhere = edit({ target: { scope: KnowledgeScope.You }, topicKey: 'ui.all' });
  expect(everywhere.tags).toEqual({ ...desktop, parts: [] });

  state('ui.menus', 'menus', desktop);
  state('ui.whole-app', 'whole app', { ...desktop, parts: ['apps/desktop', 'apps/desktop/e2e'] });
  state('ui.other', 'other', { ...desktop, parts: ['apps/desktop_old'] });
  const within = (part: string) => list(project.id, { within: { parts: [part], areas: [] } });
  expect(within('apps/desktop')).toEqual(['menus', 'whole app']);
  expect(within('apps/desktop/src/shell')).toEqual(['menus', 'whole app']);
  expect(within('apps/desktop/e2e')).toEqual(['whole app']);
  expect(list(project.id, { everywhere: { placed: [] } })).toEqual(['tables']);
});
