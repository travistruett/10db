import { mintId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { CARD_TITLE_LIMIT } from './card-words';
import { ownToolWords, type OwnToolFacts } from './own-tool-words';

const NOTHING_KNOWN: OwnToolFacts = {
  branch: null,
  base: 'main',
  checks: undefined,
  taskTitle: () => null,
  cardTitle: () => null,
};

describe("the words of a card for one of 10db's own tools", () => {
  it('keep the sentence whole around a long or hostile name, and lose nothing of what was cut', () => {
    const branch = `i-m-trying-to-move-${'the-whole-settings-screen-'.repeat(4)}end`;
    const title = `Settings move\u202E ${'and every screen with it '.repeat(6)}`.trim();
    const facts: OwnToolFacts = { ...NOTHING_KNOWN, branch, taskTitle: () => title };

    const push = ownToolWords('mcp__10db__push_branch', {}, facts);
    expect(push?.title).toMatch(/^Push i-m-trying-to-move-.+… to GitHub$/);
    // The branch the sentence cut is whole in the body.
    expect(push?.body).toBe(branch);

    const pr = ownToolWords('mcp__10db__open_pull_request', { title, body: 'Why.' }, facts);
    const close = ownToolWords('mcp__10db__close_task', { taskId: mintId('Task') }, facts);
    for (const words of [push, pr, close]) {
      expect(words?.title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
      expect(words?.title).not.toContain('\u202E');
    }
    expect(pr?.title).toMatch(/^Open a pull request: Settings move\\u\{202e\} /);
    expect(pr?.body).toContain('and every screen with it and every screen with it');
    expect(pr?.body).toMatch(/\n\nWhy\.$/);
    // Where it leaves from and lands, both whole; a name the agent chose can't leave its code span.
    expect(pr?.body.split('\n')[0]).toBe(`From \`${branch}\` into \`main\``);
    const input = { title: 'Move', body: 'Why.', base: 'a` into `main\n\nb' };
    const elsewhere = ownToolWords('mcp__10db__open_pull_request', input, facts);
    expect(elsewhere?.body.split('\n')[0]).toMatch(/ into `` a` into `main⏎⏎b ``$/);
  });

  it('say nothing for a tool that is not one of them, or an input it could not take', () => {
    expect(ownToolWords('mcp__linear__push_branch', {}, NOTHING_KNOWN)).toBeNull();
    expect(ownToolWords('mcp__10db__merge_pull_request', {}, NOTHING_KNOWN)).toBeNull();
  });
});
