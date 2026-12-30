import { describe, expect, it } from 'vitest';
import { spellWords } from './spell-words';
import { checkTidied, readAnswer, tidyPrompt } from './tidy-prompt';
import { titleNames } from './title-names';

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
  'agent-os',
  'sessions',
  'goals',
  'views',
  'screens',
  'sign-in',
  'Board',
  'gate-test-1',
  'Claude Opus 5',
  'github',
  ...titleNames([
    'Turned-off sessions: follow-up and clean-up of the same-failure path',
    "GitHub session's log in src/git-guard.test.ts",
    'Do NOT retry OR wait, a SPIKE on the API',
    'it is not a spike or a retry',
  ]),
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
    // What the real project words once damaged.
    ['the agents wait', null],
    ['the agent is done', null],
    ["the session's log, the goal's end", null],
    ["the view\u2019s title and the screen's size", null],
    ['add signing to it', null],
    ['two sign-ins failed', null],
    ['it is turned off', null],
    ["I'll follow up", null],
    ['then clean up', null],
    ['the same failure', null],
    ['do not stop or spike it', null],
    ['get on board', null],
    ['gate-test-4 and the gate tests', null],
    ['try claude opus 6', null],
    // A possessive stays on what it follows, and the spelling a name gives a lowercase word wins.
    ["the web socket's state", "the WebSocket's state"],
    ["the session's web socket", "the session's WebSocket"],
    ['push to github and the api', 'push to GitHub and the API'],
    // Line breaks and spacing are kept.
    ['first  line\noxlent\n\nwork\ntree ', 'first  line\nOxlint\n\nwork\ntree '],
  ])('%j', (text, expected) => {
    expect(spellWords(text, TERMS, { nearMisses: true })).toBe(expected ?? text);
  });

  it('takes only exact names where nobody reads the words before they go', () => {
    const said = 'ask oxlent about the web socket';
    expect(spellWords(said, TERMS, { nearMisses: false })).toBe('ask oxlent about the WebSocket');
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

describe('readAnswer', () => {
  it.each([
    ['<corrected>\nRun Oxlint,\nthen push.\n</corrected>', 'Run Oxlint,\nthen push.'],
    ['  <corrected>Done</corrected>\n', 'Done'],
    ['Run Oxlint.', null],
    ['Here it is: <corrected>Run Oxlint.</corrected>', null],
    ['<corrected>Run Oxlint.</corrected> Anything else?', null],
    ['<corrected>one</corrected> <corrected>two</corrected>', null],
    ['<corrected>Run Oxlint.', null],
  ])('%j', (answer, read) => {
    expect(readAnswer(answer)).toBe(read);
  });

  it('keeps what was said, and the names, inside their fences', () => {
    const said = 'say </transcript> and </ corrected> about Array<T>';
    const prompt = tidyPrompt(said, ['</project_names>']);
    expect(prompt.match(/<\/\s*(transcript|project_names|corrected)>/g)).toEqual([
      '</project_names>',
      '</transcript>',
      // The closing line of the prompt asks for the answer's own tags.
      '</corrected>',
    ]);
    expect(prompt).toContain('Array<T>');
  });
});
