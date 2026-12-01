import { SETTINGS_SECTIONS, type SettingsSection, type SettingsSectionKey } from './sections';

/** One setting the index found in a section's components (`generated/settings-index.ts`). */
export interface SettingsIndexEntry {
  readonly section: SettingsSectionKey;
  readonly kind: 'row' | 'card' | 'integration';
  readonly label: string;
  readonly description?: string;
  readonly terms?: string;
  /** The `?focus=` name the element scrolls to; a setting without one opens its section. */
  readonly focus?: string;
}

/** A search result: a section, or a setting inside one. */
export interface SettingsHit {
  readonly id: string;
  readonly label: string;
  readonly section: SettingsSection;
  readonly focus?: string;
}

const MAX_HITS = 30;

interface Candidate {
  readonly hit: SettingsHit;
  /** Words matched, nearest first: the label, then the section, then everything else. */
  readonly label: string;
  readonly section: string;
  readonly rest: string;
  readonly order: number;
}

function candidates(
  index: readonly SettingsIndexEntry[],
  sections: readonly SettingsSection[],
): readonly Candidate[] {
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const found: Candidate[] = sections.map((section) => ({
    hit: { id: `section:${section.key}`, label: section.label, section },
    label: section.label.toLowerCase(),
    section: '',
    rest: (section.subhead ?? '').toLowerCase(),
    order: 0,
  }));
  index.forEach((entry, i) => {
    const section = byKey.get(entry.section);
    if (section === undefined) return;
    found.push({
      hit: {
        id: `${entry.section}:${String(i)}`,
        label: entry.label,
        section,
        ...(entry.focus === undefined ? {} : { focus: entry.focus }),
      },
      label: entry.label.toLowerCase(),
      section: section.label.toLowerCase(),
      rest: `${entry.description ?? ''} ${entry.terms ?? ''} ${section.subhead ?? ''}`.toLowerCase(),
      order: 1,
    });
  });
  return found;
}

/** 0 when the label starts with the query, 1 when it holds it, 2 when the label holds every word, then the section, then the rest; null for no match. */
function rank(c: Candidate, query: string, words: readonly string[]): number | null {
  if (c.label.startsWith(query)) return 0;
  if (c.label.includes(query)) return 1;
  if (words.every((w) => c.label.includes(w))) return 2;
  if (words.every((w) => `${c.label} ${c.section}`.includes(w))) return 3;
  if (words.every((w) => `${c.label} ${c.section} ${c.rest}`.includes(w))) return 4;
  return null;
}

/**
 * The sections and settings matching a typed query, from both scopes: a case-insensitive match over label,
 * description, search terms and section, the label's matches first, a section before a setting of the same rank.
 */
export function searchSettings(
  query: string,
  index: readonly SettingsIndexEntry[],
  sections: readonly SettingsSection[] = SETTINGS_SECTIONS.filter((s) => s.built),
): readonly SettingsHit[] {
  const text = query.trim().toLowerCase();
  if (text === '') return [];
  const words = text.split(/\s+/);
  const ranked: { c: Candidate; rank: number }[] = [];
  for (const c of candidates(index, sections)) {
    const r = rank(c, text, words);
    if (r !== null) ranked.push({ c, rank: r });
  }
  ranked.sort(
    (a, b) => a.rank - b.rank || a.c.order - b.c.order || a.c.label.localeCompare(b.c.label, 'en'),
  );
  return ranked.slice(0, MAX_HITS).map((r) => r.c.hit);
}
