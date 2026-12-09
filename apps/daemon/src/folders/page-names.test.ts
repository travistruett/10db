import { describe, expect, it } from 'vitest';
import { titleCase } from '@10db/contracts';
import { pageLabels } from './page-names';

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

  it('keeps every label within 40 characters', () => {
    const long = 'a-very-long-page-name-that-goes-well-past-the-limit-of-forty';
    const same = Array.from({ length: 12 }, (_, i) => ({ name: `long-${String(i)}`, stem: long }));
    const labels = pageLabels([{ name: long }, ...same], []);
    expect(labels.every((l) => l.length <= 40)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels[0]).toMatch(/…$/u);
  });

  it('compares labels past case and hyphens', () => {
    expect(pageLabels([{ name: 'signin', label: 'Sign-in' }], ['sign in'])).toEqual([
      'Sign-in (2)',
    ]);
  });

  it('numbers a page whose qualifier is too long for a label', () => {
    const deep = [
      { name: 'knowledge', route: '/knowledge' },
      { name: 'knowledge-2', stem: 'knowledge', route: '/team/settings/knowledge' },
      {
        name: 'knowledge-3',
        stem: 'knowledge',
        route: '/organizations/[id]/workspace/settings/knowledge',
      },
      { name: 'people', route: '/people' },
      { name: 'billing', route: '/billing' },
    ];
    const labels = pageLabels(deep, []);
    expect(labels.every((l) => l.length <= 40)).toBe(true);
    expect(new Set(labels.map((l) => l.toLowerCase())).size).toBe(5);
  });
});
