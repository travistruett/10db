import { FolderHolderKind, mintId, type FolderHolderDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { folderView } from './view';

const project = mintId('Project');

const holder = (kind: FolderHolderKind, name: string, more = 0): FolderHolderDto => ({
  kind,
  name,
  more,
  chatId: null,
  what: null,
});

// The view the session bar and the composer read: words per holder and who keeps a chat out.
describe('folderView', () => {
  const rows: {
    readonly name: string;
    readonly holders: readonly FolderHolderDto[];
    readonly keepsChatOut: readonly boolean[];
  }[] = [
    { name: 'free', holders: [], keepsChatOut: [] },
    {
      name: 'a task keeps a chat out',
      holders: [holder(FolderHolderKind.Lane, 'Bump vite', 2)],
      keepsChatOut: [true],
    },
    {
      name: 'a chat shares with a chat',
      holders: [holder(FolderHolderKind.ChatTurn, 'Retry login')],
      keepsChatOut: [false],
    },
  ];

  it.each(rows)('$name', ({ holders, keepsChatOut }) => {
    const view = folderView(project, 'main', holders);
    expect(view.branch).toBe('main');
    expect(view.holders.map((h) => h.keepsChatOut)).toEqual(keepsChatOut);
  });

  it('words each holder as a notice does', () => {
    const view = folderView(project, null, [holder(FolderHolderKind.Lane, 'Bump vite', 2)]);
    expect(view.holders[0]?.words).toBe('the task ‘Bump vite’ and 2 more');
  });
});
