import { NavLink, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { SETTINGS_INDEX } from './generated/settings-index';
import { searchSettings, type SettingsHit } from './settings-search';
import { SettingsScope } from './sections';

const SCOPE_NAME: Readonly<Record<SettingsScope, string>> = {
  [SettingsScope.Project]: 'This Project',
  [SettingsScope.App]: 'All Projects',
};

/** The hits for a typed query, over every section the sidebar can open. */
export function useSettingsHits(query: string, available: (hit: SettingsHit) => boolean) {
  return searchSettings(query, SETTINGS_INDEX).filter(available);
}

/** Opens a hit: its section, scrolled to the setting when the index has a name for it. */
export function useOpenHit(): (hit: SettingsHit) => void {
  const navigate = useNavigate();
  return (hit) => {
    void navigate({
      to: '/settings/$section',
      params: { section: hit.section.key },
      ...(hit.focus === undefined ? {} : { search: { focus: hit.focus } }),
    });
  };
}

/** What the sidebar lists while a search is typed: one line per hit, with where it lives under its name. */
export function SettingsSearchResults({
  hits,
  active,
  onOpen,
}: {
  readonly hits: readonly SettingsHit[];
  readonly active: number;
  readonly onOpen: (hit: SettingsHit) => void;
}) {
  const activeId = hits[active]?.id;
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);
  if (hits.length === 0)
    return (
      <Text size="xs" c="dimmed" px="sm" py="xs">
        No settings match.
      </Text>
    );
  return hits.map((hit, i) => (
    <NavLink
      key={hit.id}
      ref={i === active ? current : undefined}
      component="button"
      type="button"
      label={hit.label}
      description={`${hit.section.label} · ${SCOPE_NAME[hit.section.scope]}`}
      active={i === active}
      py={4}
      styles={{ label: { fontSize: 13 }, description: { fontSize: 11 } }}
      // Pressing a result keeps focus in the search box, so nothing re-renders between the press and the click.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        onOpen(hit);
      }}
    />
  ));
}
