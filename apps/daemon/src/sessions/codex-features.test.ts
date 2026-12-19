import { describe, expect, it } from 'vitest';
import { parseCodexFeatures } from './codex-features';

describe('parseCodexFeatures', () => {
  it('reads each line of codex features list and skips anything else', () => {
    const output = [
      'WARNING: proceeding, even though we could not create PATH aliases: Operation not permitted',
      'code_mode                                under development  false',
      'guardianv2.thread_context                removed            false',
      'hooks                                    stable             true',
      '',
    ].join('\n');
    expect(parseCodexFeatures(output)).toEqual([
      {
        name: 'code_mode',
        stage: 'under development',
        enabled: false,
        title: null,
        description: null,
      },
      {
        name: 'guardianv2.thread_context',
        stage: 'removed',
        enabled: false,
        title: null,
        description: null,
      },
      { name: 'hooks', stage: 'stable', enabled: true, title: null, description: null },
    ]);
  });
});
