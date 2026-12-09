import { describe, expect, it } from 'vitest';
import { pageLabels, titleCase } from './page-names';

describe('page names', () => {
  it('title-cases the words of a slug', () => {
    expect(titleCase('my-settings')).toBe('My Settings');
    expect(titleCase('role-clarity')).toBe('Role Clarity');
    expect(titleCase('select-firm')).toBe('Select Firm');
  });

  it('tells a clashing name apart by where its page lives', () => {
    const labels = pageLabels(
      [
        { name: 'knowledge-2', stem: 'knowledge', route: '/app/knowledge' },
        { name: 'home-2', stem: 'home', route: '/app/home' },
        { name: 'home', route: '/' },
        { name: 'select-firm', route: '/select-firm' },
        { name: 'blueprint-2', stem: 'blueprint', route: '/blueprint' },
        { name: 'blueprint-3', stem: 'blueprint' },
      ],
      ['knowledge', 'blueprint'],
    );
    expect(labels).toEqual([
      'Knowledge (App)',
      'Home (App)',
      'Home',
      'Select Firm',
      'Blueprint · /blueprint',
      'Blueprint (2)',
    ]);
  });
});
