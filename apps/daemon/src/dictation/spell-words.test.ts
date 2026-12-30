import { describe, expect, it } from 'vitest';
import { spellWords } from './spell-words';
import { checkTidied } from './tidy-prompt';

const TERMS = [
  '10db',
  'Router',
  'router',
  'WebSocket',
  'Playwright',
  'Oxlint',
  'worktree',
  'Durable Object',
  'vitest',
  'ActionIcon',
  'gate',
  'ui',
  'CI',
  '.env',
  'C',
];

describe('spellWords', () => {
  it.each([
    // Plain English comes back as it was.
    ['Can you check the new list before we ship it today?', null],
    ['Gate the release. UI work is in a box.', null],
    ['I see a c in the notes', null],
    // Terms split across words.
    ['open a work tree', 'open a worktree'],
    ['the web socket closed', 'the WebSocket closed'],
    ['a durable object and ten db', 'a Durable Object and ten db'],
    ['run 10 DB now', 'run 10db now'],
    ['use the action icon', 'use the ActionIcon'],
    // One letter out, for a long term that is not a plain lowercase word.
    ['ask oxlent', 'ask Oxlint'],
    ['Playright failed', 'Playwright failed'],
    // Too short, a plain lowercase term, or another first letter: left alone.
    ['the vitess run', null],
    ['list the worktrie', null],
    ['the boxlint run', null],
    // A near miss never swallows the word beside a term.
    ['run Playwright a second time', null],
    ['ci is red', 'CI is red'],
    // Punctuation stays, and a window never crosses it.
    ['is it ci?', 'is it CI?'],
    ['(work tree), then', '(worktree), then'],
    ['open the .env file', null],
    ['Do the work. Tree shaking is next', null],
    ['work, tree and web; socket', null],
    ['work -- tree', null],
    // Line breaks and spacing are kept.
    ['first  line\noxlent\n\nwork\ntree ', 'first  line\nOxlint\n\nwork\ntree '],
  ])('%j', (text, expected) => {
    expect(spellWords(text, TERMS)).toBe(expected ?? text);
  });
});

describe('checkTidied', () => {
  const words = 'um can you move the router into the new worktree and run vitest';

  it.each([
    ['Can you move the Router into the new worktree and run Vitest?', true],
    ['  Can you move the router into the new worktree, and run vitest.\n', true],
    // Too long, too short, or too much of it replaced.
    [`${words} and then open a pull request with all of it`, false],
    ['Done.', false],
    ['please delete every file in this whole folder right now before you do', false],
    ['', false],
  ])('%j', (answer, used) => {
    expect(checkTidied(words, answer)).toBe(used ? answer.trim() : null);
  });
});
