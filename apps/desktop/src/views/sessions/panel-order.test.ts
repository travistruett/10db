import { ChatId, NestedKnows, ProjectId, type ChatDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { dropTarget, panelGroups, panelOrder, rowsInside, unfoldedRows } from './panel-order';
import { foldedState, RowMark, rowState, type RowState } from './row-state';
import { draftKey } from './session-drafts';
import { TabState } from './tab-state';

const PROJECT = ProjectId.parse('prj_01a1e181-e4df-726a-9cc7-a42620c8c988');
const id = (name: string): ChatId =>
  ChatId.parse(`cht_01a1e181-e4df-726a-9cc7-${name.charCodeAt(0).toString(16).padStart(12, '0')}`);
const key = (name: string): string => draftKey.chat(id(name));

/** Open sessions as `a`, `b<a`, `c<b<a`: a name, then the sessions above it, nearest first; in strip order. */
const rowsOf = (...open: readonly string[]) => {
  const chats = open.map((line, tabPosition) => {
    const [own = '', ...above] = line.split('<');
    const [parent, ...rest] = above.map(id);
    return {
      id: id(own),
      projectId: PROJECT,
      title: own,
      tabPosition,
      parent:
        parent === undefined
          ? null
          : { chatId: parent, title: '', knows: NestedKnows.Conversation, seq: 1, above: rest },
      // Only what the order reads.
    } as unknown as ChatDto;
  });
  return panelOrder(panelGroups([{ id: PROJECT }], chats, []));
};
const drawn = (rows: ReturnType<typeof rowsOf>): string[] =>
  rows.map((row) =>
    row.kind === 'chat' ? `${'·'.repeat(row.under.length)}${row.chat.title}` : 'fresh',
  );

describe('the tree of open sessions', () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ['nested ones follow their parent', ['a', 'd', 'b<a', 'c<b<a'], ['a', '·b', '··c', 'd']],
    ['siblings go by their place', ['c<a', 'a', 'b<a'], ['a', '·c', '·b']],
    ['a closed parent leaves its place to the one above', ['a', 'c<b<a'], ['a', '·c']],
    ['a closed top leaves its nested ones on top', ['b<a', 'c<b<a', 'd'], ['b', '·c', 'd']],
  ])('%s', (_name, open, expected) => {
    expect(drawn(rowsOf(...open))).toEqual(expected);
  });

  it('hides what a folded session holds, the one on screen apart', () => {
    const rows = rowsOf('a', 'b<a', 'c<b<a', 'd');
    expect(drawn(unfoldedRows(rows, new Set([key('a')]), null))).toEqual(['a', 'd']);
    expect(drawn(unfoldedRows(rows, new Set([key('b')]), null))).toEqual(['a', '·b', 'd']);
    expect(drawn(unfoldedRows(rows, new Set([key('a')]), key('c')))).toEqual(['a', '··c', 'd']);
    expect(drawn(rowsInside(rows, key('a')))).toEqual(['·b', '··c']);
  });

  it.each<[string, string, string | null]>([
    ['a', 'd', 'd'],
    ['d', 'c', 'a'],
    ['b', 'e', 'e'],
    ['a', 'c', null],
    ['b', 'd', null],
    ['c', 'e', null],
  ])('dropping %s on %s takes the place of %s', (moved, over, place) => {
    const rows = rowsOf('a', 'b<a', 'c<b<a', 'e<a', 'd');
    const at = rows.find((row) => row.kind === 'chat' && row.chat.title === place);
    const drop = dropTarget(rows, key(moved), key(over));
    expect(drop?.position ?? null).toBe(at?.kind === 'chat' ? at.chat.tabPosition : null);
  });
});

describe('a session whose turn ended with a subagent still running', () => {
  it('still shows work going on, and keeps an unseen reply in bold', () => {
    const state = rowState({
      tab: TabState.NewReply,
      place: null,
      pullRequest: 'open',
      subagents: 1,
    });
    expect(state).toMatchObject({
      mark: RowMark.Working,
      bold: true,
      spoken: 'new reply, a subagent is running',
    });
  });
});

describe('a folded session', () => {
  const state = (mark: RowMark | null, spoken = '', bold = false): RowState => ({
    mark,
    bold,
    dim: false,
    spoken,
  });

  it.each<[string, RowState, readonly RowState[], Partial<RowState>]>([
    [
      'none nested',
      state(RowMark.Working, 'working'),
      [],
      { mark: RowMark.Working, spoken: 'working' },
    ],
    [
      'one inside needs the builder',
      state(RowMark.Working, 'working'),
      [state(RowMark.PullRequest, 'pull request open'), state(RowMark.NeedsYou, 'needs you')],
      { mark: RowMark.NeedsYou, spoken: 'working, 2 nested, one needs you' },
    ],
    [
      'its own mark is the most urgent',
      state(RowMark.Error, 'stopped'),
      [state(RowMark.Error, 'stopped')],
      { mark: RowMark.Error, spoken: 'stopped, 1 nested' },
    ],
    [
      'a reply inside not seen',
      state(null),
      [state(null, 'new reply', true)],
      { mark: null, bold: true, spoken: '1 nested' },
    ],
  ])('%s', (_name, own, inside, expected) => {
    expect(foldedState(own, inside)).toMatchObject(expected);
  });
});
