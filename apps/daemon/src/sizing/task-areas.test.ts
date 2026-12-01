import { describe, expect, it } from 'vitest';
import { areasForTask } from './task-areas';

const area = (name: string, globs: string[], catchAll?: true) => ({
  name,
  globs,
  ...(catchAll === undefined ? {} : { catchAll }),
});

describe('areasForTask', () => {
  const areas = [
    area('daemon', ['apps/daemon/**']),
    area('repo', ['**'], true),
    area('ui', ['ui/**']),
  ];

  it('takes the judge’s area, else the catch-all, else every area', () => {
    expect(areasForTask(areas, 'ui')).toEqual(['ui']);
    expect(areasForTask(areas, 'migrations')).toEqual(['repo']);
    expect(areasForTask(areas, null)).toEqual(['repo']);
    expect(areasForTask([area('a', ['a/**']), area('rest', ['**'])], null)).toEqual(['rest']);
    expect(areasForTask([area('a', ['a/**']), area('b', ['b/**'])], null)).toEqual(['a', 'b']);
  });
});
