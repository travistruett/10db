import { DEFAULT_HAZARDS } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { unreadableHazard } from './unread-hazards';

const deps = DEFAULT_HAZARDS.filter((hazard) => hazard.name === 'deps');

describe('unreadableHazard reads pnpm value flags from the shared flag table', () => {
  it('asks with the deps hazard unclaimed when a value flag may leave $SUB as the subcommand', () => {
    for (const command of [
      // `test` is the reporter's value and $SUB is the subcommand.
      'pnpm --reporter test $SUB x',
      'pnpm --loglevel lint $SUB x',
      'pnpm --registry build $SUB x',
      'pnpm --store-dir test $SUB x',
      // The tag's value may be empty, leaving `test` after `--filter` and $SUB as the subcommand.
      'pnpm --tag --filter test $SUB x',
      // The same with a dash word after a value flag, or a flag in neither of pnpm's lists.
      'pnpm --reporter -r test $F',
      'pnpm --filter -F test $F',
      'pnpm --unknown test $F',
      'pnpm --unknown=x test $F',
      'pnpm -Z test $F',
      // `vp exec` runs another program.
      'pnpm exec vp exec $F',
    ]) {
      expect.soft(unreadableHazard(command, deps), command).not.toBeNull();
    }
  });

  it('reads a word after a fixed script as an argument', () => {
    for (const command of [
      'pnpm --reporter silent test $F',
      'pnpm --loglevel error lint $F',
      'pnpm --filter @10db/daemon test $F',
      'pnpm -r --filter=@10db/daemon lint $F',
      'pnpm --reporter=silent test $F',
      'pnpm --dir apps/daemon exec prettier --check $F',
      'pnpm exec vp check $F',
    ]) {
      expect.soft(unreadableHazard(command, deps), command).toBeNull();
    }
  });
});
