import {
  KnowledgeListShelf,
  KnowledgeScope,
  PrincipleKind,
  SourceKind,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { insertDecision } from './decisions';
import { insertSource } from './knowledge';
import { pageKnowledge } from './knowledge-list';
import type { Store } from './store';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

function list(
  projectId: ProjectId,
  narrow: { scopes?: KnowledgeScope[]; areas?: string[] },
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
