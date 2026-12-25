import {
  KnowledgeItemKind,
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
import { getPrinciple, insertPrinciple, supersedePrinciple } from './principles';
import { searchDecisions, searchPrinciples } from './knowledge-search';
import { lostIds, suggestionsKept, tagRecords, untaggedIds } from './tagging';
import { patchProject } from './projects';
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
  expect(list(project.id, { everywhere: { whole: [] } })).toEqual(['tables']);
});

it('tags records in place, passes over a replaced one, and asks about each only once', () => {
  const project = seedProject(store);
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
  const here = { scope: KnowledgeScope.Project, projectId: project.id };
  const state = (topicKey: string, target: Parameters<typeof insertPrinciple>[1]['target']) =>
    store.write((ctx) =>
      insertPrinciple(ctx, { ...rest, target, topicKey, statement: `${topicKey} words` }),
    ).value.id;
  const tables = state('ui.tables', here);
  const always = state('work.always', { scope: KnowledgeScope.You });
  const old = state('git.old', here);
  const renewed = store.write((ctx) =>
    supersedePrinciple(ctx, old, {
      ...rest,
      target: here,
      topicKey: 'git.old',
      statement: 'newer words',
    }),
  ).value.id;
  const untagged = () => untaggedIds(store.db, project.id, KnowledgeItemKind.Principle);
  expect(untagged()).toEqual([renewed, always, tables]);

  const none = { parts: [], kinds: [], stages: [] };
  const desktop = { ...none, parts: ['apps/desktop'] };
  const tag = (id: typeof tables, tags: KnowledgeTags) =>
    ({ kind: KnowledgeItemKind.Principle, id, tags }) as const;
  const tagged = store.write((ctx) =>
    tagRecords(ctx, project.id, {
      records: [tag(tables, desktop), tag(always, none), tag(old, desktop)],
      suggested: { sure: 3, kept: 2 },
    }),
  );
  expect(tagged.value).toBe(2);
  expect(tagged.events.map((e) => e.type)).toEqual(['knowledge.tagged']);
  // Left everywhere on purpose is an answer too, which new words that name no tags keep.
  store.write((ctx) =>
    supersedePrinciple(ctx, always, {
      ...rest,
      target: { scope: KnowledgeScope.You },
      topicKey: 'work.always',
      statement: 'always, reworded',
    }),
  );
  expect(untagged()).toEqual([renewed]);
  expect(list(project.id, { within: { parts: ['apps/desktop'], areas: [] } })).toEqual([
    'ui.tables words',
  ]);
  expect(searchPrinciples(store.db, project.id, 'tables', 5).map((p) => p.tags)).toEqual([desktop]);
  expect(suggestionsKept(store.db, project.id, 5)).toEqual({ sure: 3, kept: 2 });

  // The builder's own record is of no one repository, so the whole write is refused.
  const everyProject = state('work.every', { scope: KnowledgeScope.You });
  expect(() =>
    store.write((ctx) =>
      tagRecords(ctx, project.id, {
        records: [tag(renewed, desktop), tag(everyProject, desktop)],
        suggested: { sure: 0, kept: 0 },
      }),
    ),
  ).toThrow(/names no part/);
  expect(untagged()).toEqual([everyProject, renewed]);
});

it('keeps what an area recorded when a save removes the area, and both rules of a shared key', () => {
  const project = seedProject(store, {
    areas: [{ name: 'desk', globs: ['apps/desktop/**', './apps/x/**'] }],
  });
  const sourceId = store.write((ctx) => insertSource(ctx, SourceKind.Daemon, {})).value;
  const area = { scope: KnowledgeScope.Area, projectId: project.id, area: 'desk' } as const;
  const here = { scope: KnowledgeScope.Project, projectId: project.id } as const;
  store.write((ctx) =>
    insertDecision(ctx, {
      projectId: project.id,
      question: 'Which table library?',
      choice: 'The house one',
      rationale: 'One look',
      decidedBy: 'builder',
      scope: area.scope,
      area: area.area,
      sourceId,
    }),
  );
  const rule = (
    target: typeof area | typeof here,
    statement: string,
    topicKey = 'ui.tables',
    status:
      | typeof PrincipleStatus.Proposed
      | typeof PrincipleStatus.Confirmed = PrincipleStatus.Confirmed,
  ) =>
    store.write((ctx) =>
      insertPrinciple(ctx, {
        target,
        statement,
        kind: PrincipleKind.Policy,
        topicKey,
        status,
        sourceId,
        sourceQuote: null,
        speaker: 'builder',
        confirmedBy: status === PrincipleStatus.Confirmed ? 'builder' : null,
      }),
    ).value.id;
  rule(here, 'project tables');
  rule(area, 'desk tables');
  // Two proposals: one replaces its area's rule, the other has none there but shares a key with the project's.
  const replacing = rule(area, 'new desk tables', 'ui.tables', PrincipleStatus.Proposed);
  rule(here, 'project lists', 'ui.lists');
  const apart = rule(area, 'desk lists', 'ui.lists', PrincipleStatus.Proposed);

  const moved = store.write((ctx) =>
    patchProject(ctx, project.id, { areas: [{ name: 'docs', globs: ['docs/**'] }] }),
  );

  expect(moved.events.map((e) => e.type)).toContain('knowledge.moved');
  const inFolder = { within: { parts: ['apps/desktop'], areas: [] } };
  expect(list(project.id, inFolder)).toEqual(['Which table library?', 'desk tables']);
  expect(searchDecisions(store.db, project.id, 'table library', 5)).toMatchObject([
    { question: 'Which table library?', choice: 'The house one', rationale: 'One look' },
  ]);
  expect(
    searchPrinciples(store.db, project.id, 'tables', 5)
      .map((p) => p.topicKey)
      .sort(),
  ).toEqual(['ui.tables', 'ui.tables-2']);
  expect([replacing, apart].map((id) => getPrinciple(store.db, id).topicKey)).toEqual([
    'ui.tables-2',
    'ui.lists-2',
  ]);
});

it('files a lost record at the project, passes over one whose area is back, and logs where it was', () => {
  const project = seedProject(store);
  const sourceId = store.write((ctx) => insertSource(ctx, SourceKind.Daemon, {})).value;
  const decision = (question: string, area: string) =>
    store.write((ctx) =>
      insertDecision(ctx, {
        projectId: project.id,
        question,
        choice: 'c',
        rationale: 'r',
        decidedBy: 'builder',
        scope: KnowledgeScope.Area,
        area,
        sourceId,
      }),
    ).value;
  const lost = decision('lost', 'gone');
  const back = decision('back', 'api');
  expect(lostIds(store.db, project.id, KnowledgeItemKind.Decision)).toEqual([lost]);
  const tags = { parts: ['apps/desktop'], kinds: [], stages: [] };

  const saved = store.write((ctx) =>
    tagRecords(ctx, project.id, {
      records: [back, lost].map((id) => ({ kind: KnowledgeItemKind.Decision, id, tags })),
      suggested: { sure: 0, kept: 0 },
    }),
  );

  expect(saved.value).toBe(1);
  expect(saved.events.find((e) => e.type === 'knowledge.moved')?.data).toEqual({
    records: [{ kind: 'decision', id: lost, area: 'gone' }],
  });
  expect(list(project.id, { within: { parts: ['apps/desktop'], areas: [] } })).toEqual(['lost']);
  expect(list(project.id, { areas: ['api'] })).toEqual(['back']);
  expect(lostIds(store.db, project.id, KnowledgeItemKind.Decision)).toEqual([]);
});
