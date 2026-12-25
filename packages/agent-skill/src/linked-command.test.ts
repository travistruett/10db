import { ExternalKind, mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { listRow, projectRow, runAgainst } from './fake-app';

const project = projectRow(mintId('Project'), 'alpha');
const linkedTo = (key: string) => ({
  external: {
    kind: ExternalKind.Linear,
    id: key,
    issueId: `issue-${key}`,
    url: `https://linear.app/demo/issue/${key}`,
  },
});
const rows = [
  listRow(mintId('Task'), 'A longer key', linkedTo('AMP-160')),
  listRow(mintId('Task'), 'The task', linkedTo('AMP-16')),
  listRow(mintId('Task'), 'AMP-57 importer', {}),
];
const linked = (...keys: string[]) =>
  runAgainst(['linked', 'alpha', ...keys], (path) =>
    Response.json(path === '/projects' ? [project] : rows),
  );

describe('linked', () => {
  it('matches a whole issue key, never part of one or a title', async () => {
    const { out, error } = await linked('AMP-16', 'AMP-1', 'AMP-57');
    expect(error).toBeUndefined();
    expect(JSON.parse(out)).toMatchObject({
      results: [
        { key: 'AMP-16', found: true, task: { title: 'The task' } },
        { key: 'AMP-1', found: false },
        { key: 'AMP-57', found: false },
      ],
    });
  });

  it('refuses the whole list for one bad key, before it reads anything', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `AMP-${String(i + 1)}`);
    const refused = [
      ...['amp-56', 'AMP', 'AMP-0', 'https://linear.app/demo/issue/AMP-56', 'AMP-56,AMP-57'].map(
        (bad) => ({ keys: ['AMP-56', bad], says: `${bad} isn't a Linear issue key` }),
      ),
      { keys: tooMany, says: 'at most 100 keys; got 101' },
    ];
    for (const { keys, says } of refused) {
      const { error, asked } = await linked(...keys);
      expect(error).toContain(says);
      expect(asked).toEqual([]);
    }
  });
});
