import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { chooseTaskAreas } from './task-areas';

const area = (name: string) => ({ name, globs: [`${name}/**`] });
const text = { title: 't', description: '', acceptanceCriteria: ['c'] };
const deps = { judge: null, floor: () => 0.5, log: silentLogger };
const id = mintId('Project');

describe('chooseTaskAreas without a judge', () => {
  it('claims every area but the isolate ones, or the only area', async () => {
    const areas = [area('a'), area('b'), area('migrations')];
    expect(await chooseTaskAreas(deps, { id, areas, isolate: ['migrations'] }, text)).toEqual([
      'a',
      'b',
    ]);
    expect(
      await chooseTaskAreas(deps, { id, areas, isolate: ['a', 'b', 'migrations'] }, text),
    ).toEqual(['a', 'b', 'migrations']);
    expect(await chooseTaskAreas(deps, { id, areas: [area('a')], isolate: [] }, text)).toEqual([
      'a',
    ]);
  });
});
