import { describe, expect, it } from 'vitest';
import { ATTACHABLE_SYMPTOMS, isAttachable, SymptomKind } from './cause';

describe('which cards may attach to a cause', () => {
  it('attaches exactly the symptom kinds, never a card the builder owns or a kind it does not know', () => {
    expect(Object.keys(ATTACHABLE_SYMPTOMS).sort()).toEqual(Object.values(SymptomKind).sort());
    for (const kind of Object.values(SymptomKind)) expect(isAttachable(kind)).toBe(true);

    const builders = [
      'question',
      'proposal',
      'permission',
      'guardrail',
      'sensitive-write',
      'acceptance',
      'watchpoint',
      'money',
      'failed-run',
      'a-new-kind',
      'constructor',
      'toString',
      '',
    ];
    for (const kind of builders) expect(isAttachable(kind)).toBe(false);
  });
});
