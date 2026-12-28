import { NO_TAGS, WorkStage } from '@10db/contracts';
import { expect, it } from 'vitest';
import { readTags } from './question';

const part = (path: string) => ({ path, name: path, parent: null });
const choices = {
  parts: ['apps/daemon', 'apps/desktop', 'a', 'b', 'c', 'd', 'e'].map(part),
  kinds: [{ key: 'ui', label: 'UI', description: '' }],
};
const one = { text: 'words', ofProject: true };

it.each([
  [
    'prose around the array, and parts by number',
    'Here [1]:\n[{"n":1,"parts":[2],"kinds":["ui"],"stages":["outside_tasks"],"sure":true}]\nSee [1].',
    { parts: ['apps/desktop'], kinds: ['ui'], stages: [WorkStage.OutsideTasks] },
    true,
  ],
  ['a record that applies everywhere', '[{"n":1,"sure":true}]', NO_TAGS, true],
  [
    'a part that was not on the list, as unsure',
    '[{"n":1,"parts":[2,99],"sure":true}]',
    { ...NO_TAGS, parts: ['apps/desktop'] },
    false,
  ],
  [
    'a kind and a stage that were not on the list, as unsure',
    '[{"n":1,"kinds":["ux"],"stages":["testing"],"sure":true}]',
    NO_TAGS,
    false,
  ],
  [
    'more parts than one record is about, as everywhere and unsure',
    '[{"n":1,"parts":[1,2,3,4,5,6,7],"sure":true}]',
    NO_TAGS,
    false,
  ],
])('reads %s', (_, reply, tags, sure) => {
  expect(readTags(reply, [one], choices)).toEqual(new Map([[0, { tags, sure }]]));
});

it('gives a record of every project no part, unsure once it was given one, and passes over one not asked about', () => {
  const reply = '[{"n":1,"parts":[1],"sure":true},{"n":3,"parts":[1],"sure":true}]';
  expect(readTags(reply, [{ ...one, ofProject: false }, one], choices)).toEqual(
    new Map([[0, { tags: NO_TAGS, sure: false }]]),
  );
});

it.each(['I can’t do that', '[{"n":1,"parts":"all"}]', '[{"n":1,'])(
  'reads nothing in %s',
  (reply) => {
    expect(readTags(reply, [one], choices)).toBeNull();
  },
);
