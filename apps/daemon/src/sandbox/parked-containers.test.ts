import { describe, expect, test } from 'vitest';
import type { ListedContainer } from './lane-containers';
import { copyContainers } from './parked-containers';

const SOCKET = '/run/docker.sock';
const COPY = '/worktrees/copy';

const container = (id: string, at: Partial<ListedContainer> = {}): ListedContainer => ({
  id,
  names: [`/${id}`],
  image: 'app',
  binds: [],
  composeDir: null,
  composeProject: null,
  socket: SOCKET,
  ...at,
});

describe('the containers of a copy', () => {
  test('are those of its folder and its lanes’ stacks, and no one else’s', () => {
    const list = [
      container('stack-in-copy', { composeDir: `${COPY}/deploy`, composeProject: 'app' }),
      container('mounts-copy', { binds: [`${COPY}/src`] }),
      container('lane-stack', { composeDir: '/tmp/lane', composeProject: 'e2e' }),
      container('your-folder', { composeDir: '/home/me/app', composeProject: 'app' }),
      container('sibling', { composeDir: `${COPY}-other`, binds: [`${COPY}-other/src`] }),
      container('same-name', { composeDir: '/tmp/elsewhere', composeProject: 'e2e' }),
    ];
    const stacks = [{ project: 'e2e', workingDir: '/tmp/lane', socket: SOCKET }];

    expect(copyContainers(list, [COPY], stacks).map((one) => one.id)).toEqual([
      'stack-in-copy',
      'mounts-copy',
      'lane-stack',
    ]);
  });
});
