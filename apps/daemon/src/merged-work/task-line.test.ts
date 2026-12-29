import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { tasksNamedBy } from './task-line.ts';

const first = mintId('Task');
const second = mintId('Task');

describe('which tasks a pull request body names', () => {
  it.each([
    ['the task line', `What changed.\n\n10db task: ${first}\n`, [first]],
    ['a list on one line', `10db task: ${first}, \`${second}\``, [first, second]],
    ['closing words', `- Closes ${first}.\r\nFixes ${second}`, [first, second]],
    ['the same task twice', `10db task: ${first}\nResolves ${first}`, [first]],
    ['a line in backticks', `\`10db task: ${first}\``, [first]],
    ['a line after a longer fence', `\`\`\`\`\n\`\`\`\n\`\`\`\`\n10db task: ${first}`, [first]],
  ])('reads %s', (_, body, expected) => {
    expect(tasksNamedBy(body)).toEqual(expected);
  });

  it.each([
    ['a mention', `A follow-up of ${first}.`],
    ['a closing word in a sentence', `This does not close ${first}.`],
    ['a partial fix', `Fixes ${first} only partly`],
    ['a comment left in a template', `<!--\n10db task: ${first}\n-->`],
    ['an example in a code block', `\`\`\`\n10db task: ${first}\n\`\`\``],
    ['a fence inside a longer one', `\`\`\`\`\n\`\`\`\n10db task: ${first}\n\`\`\`\n\`\`\`\``],
    ['an indented code block', `An example:\n\n    10db task: ${first}`],
    ['a quoted line', `> 10db task: ${first}`],
    ['an id that is not a task', '10db task: tsk_nothing'],
  ])('reads nothing from %s', (_, body) => {
    expect(tasksNamedBy(body)).toEqual([]);
  });
});
