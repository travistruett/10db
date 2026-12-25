import { NavLink, SegmentedControl, Stack, Text } from '@mantine/core';
import {
  IconAdjustmentsHorizontal,
  IconEye,
  IconBolt,
  IconCoffee,
  IconCloudUpload,
  IconPalette,
  IconPhoto,
  IconShare,
  IconShieldCheck,
  IconColumns,
  IconCpu,
  IconRadar2,
  IconDevices,
  IconDeviceDesktop,
  IconDownload,
  IconGauge,
  IconKey,
  IconLock,
  IconServer2,
  IconMessages,
  IconLayoutDashboard,
  IconMap,
  IconBox,
  IconPlug,
  IconPuzzle,
  IconListCheck,
  IconPlaylist,
  IconListDetails,
  IconRoute,
  IconRoute2,
  IconSettings,
  IconUserPlus,
  IconUsers,
} from '@tabler/icons-react';
import { hostsAvailable } from '../../hosts/host-store';
import { SharingIcon } from '../../shell/sharing-indicator';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { useFrameSlots } from '../../shell/frame-slots';
import { PanelSearch } from '../../shell/panel-search';
import {
  isSettingsSectionKey,
  sectionByKey,
  SETTINGS_SECTIONS,
  type SettingsSection,
  SettingsScope,
  SettingsSectionKey,
} from './sections';
import { SettingsSearchResults, useOpenHit, useSettingsHits } from './settings-search-results';

const SECTION_ICON: Readonly<Record<SettingsSectionKey, typeof IconSettings>> = {
  [SettingsSectionKey.Overview]: IconLayoutDashboard,
  [SettingsSectionKey.General]: IconSettings,
  [SettingsSectionKey.PagesAndPictures]: IconPhoto,
  [SettingsSectionKey.Sharing]: IconShare,
  [SettingsSectionKey.BoardColumns]: IconColumns,
  [SettingsSectionKey.Planning]: IconListCheck,
  [SettingsSectionKey.Areas]: IconMap,
  [SettingsSectionKey.Watchpoints]: IconEye,
  [SettingsSectionKey.AllWatchpoints]: IconEye,
  [SettingsSectionKey.NetworkHosts]: IconBox,
  [SettingsSectionKey.Harness]: IconAdjustmentsHorizontal,
  [SettingsSectionKey.Team]: IconUsers,
  [SettingsSectionKey.RoutingRules]: IconRoute,
  [SettingsSectionKey.Linear]: IconListDetails,
  [SettingsSectionKey.Integrations]: IconPlug,
  [SettingsSectionKey.People]: IconUserPlus,
  [SettingsSectionKey.RemoteAccess]: SharingIcon,
  [SettingsSectionKey.Devices]: IconDevices,
  [SettingsSectionKey.Host]: IconDeviceDesktop,
  [SettingsSectionKey.KeepAwake]: IconCoffee,
  [SettingsSectionKey.Backups]: IconCloudUpload,
  [SettingsSectionKey.Capacity]: IconGauge,
  [SettingsSectionKey.Appearance]: IconPalette,
  [SettingsSectionKey.AgentSkill]: IconPuzzle,
  [SettingsSectionKey.Updates]: IconDownload,
  [SettingsSectionKey.LanePermissions]: IconShieldCheck,
  [SettingsSectionKey.Trust]: IconLock,
  [SettingsSectionKey.ProjectTrust]: IconLock,
  [SettingsSectionKey.McpServers]: IconServer2,
  [SettingsSectionKey.ProjectMcpServers]: IconServer2,
  [SettingsSectionKey.Sessions]: IconMessages,
  [SettingsSectionKey.Accounts]: IconKey,
  [SettingsSectionKey.Playbook]: IconPlaylist,
  [SettingsSectionKey.Decisions]: IconBolt,
  [SettingsSectionKey.Models]: IconCpu,
  [SettingsSectionKey.Radar]: IconRadar2,
  [SettingsSectionKey.Lanes]: IconRoute2,
};

const SCOPE_OPTIONS = [
  { value: SettingsScope.Project, label: 'This Project' },
  { value: SettingsScope.App, label: 'All Projects' },
];

function isScope(value: string): value is SettingsScope {
  return value === SettingsScope.Project || value === SettingsScope.App;
}

/** The scope's sections cut into runs that share a subhead, in order. */
function subheadRuns(scope: SettingsScope): readonly {
  readonly subhead: string | null;
  readonly sections: readonly SettingsSection[];
}[] {
  const runs: { subhead: string | null; sections: SettingsSection[] }[] = [];
  for (const s of SETTINGS_SECTIONS) {
    if (s.scope !== scope || !s.built) continue;
    // Only the app's shell keeps hosts; a browser build has none to show.
    if (s.key === SettingsSectionKey.Host && !hostsAvailable()) continue;
    const last = runs.at(-1);
    if (last?.subhead === s.subhead) last.sections.push(s);
    else runs.push({ subhead: s.subhead, sections: [s] });
  }
  return runs;
}

function SectionLinks({
  sections,
  current,
}: {
  readonly sections: readonly SettingsSection[];
  readonly current: SettingsSectionKey;
}) {
  return sections.map((s) => {
    const Icon = SECTION_ICON[s.key];
    return (
      <NavLink
        key={s.key}
        label={s.label}
        active={s.key === current}
        h={30}
        py={0}
        styles={{ label: { fontSize: 13, lineHeight: '30px' } }}
        leftSection={<Icon size={14} stroke={1.7} />}
        renderRoot={(props) => (
          <Link {...props} to="/settings/$section" params={{ section: s.key }} />
        )}
      />
    );
  });
}

function Subhead({
  subhead,
  sections,
  current,
}: {
  readonly subhead: string | null;
  readonly sections: readonly SettingsSection[];
  readonly current: SettingsSectionKey;
}) {
  const labelId = useId();
  if (subhead === null) return <SectionLinks sections={sections} current={current} />;
  return (
    <Stack gap={2} role="group" aria-labelledby={labelId} mb={4}>
      <Text id={labelId} size="xs" fw={600} c="dimmed" px="sm" pt={6} pb={2}>
        {subhead}
      </Text>
      <SectionLinks sections={sections} current={current} />
    </Stack>
  );
}

/**
 * Settings' panel: a switch between the selected project's sections and the ones that apply everywhere. It lists one
 * scope at a time, under subheads. Planned sections stay out. A search above it lists matching sections and settings
 * from both scopes in place of the list.
 */
export function SettingsNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const section = pathname.split('/')[2] ?? '';
  const current = isSettingsSectionKey(section) ? section : SettingsSectionKey.General;
  const scope = sectionByKey(current).scope;

  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const open = useOpenHit();
  const hits = useSettingsHits(
    query,
    (hit) => hit.section.key !== SettingsSectionKey.Host || hostsAvailable(),
  );
  const searching = query.trim() !== '';
  const { panelShown, showPanel } = useFrameSlots();
  const wantsFocus = useRef(false);
  const [asked, setAsked] = useState(0);

  // ⌘F while Settings is shown unfolds a folded panel, then focuses the search.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'f') return;
      // A modal owns the keyboard while it is open.
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
      event.preventDefault();
      showPanel();
      wantsFocus.current = true;
      setAsked((count) => count + 1);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [showPanel]);
  useEffect(() => {
    if (!wantsFocus.current || !panelShown) return;
    wantsFocus.current = false;
    input.current?.focus();
    input.current?.select();
  }, [asked, panelShown]);

  const pick = (hit: (typeof hits)[number]): void => {
    open(hit);
    setQuery('');
    setActive(0);
  };

  return (
    <Stack component="nav" aria-label="Settings sections" gap={2}>
      <PanelSearch
        ref={input}
        aria-label="Search settings"
        placeholder="Search settings"
        maxLength={100}
        mb={6}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && query !== '') {
            event.preventDefault();
            event.stopPropagation();
            setQuery('');
          } else if (event.key === 'ArrowDown' && searching) {
            event.preventDefault();
            setActive((i) => Math.min(i + 1, hits.length - 1));
          } else if (event.key === 'ArrowUp' && searching) {
            event.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (event.key === 'Enter' && searching) {
            const hit = hits[active];
            if (hit) pick(hit);
          }
        }}
      />
      <SegmentedControl
        aria-label="Settings scope"
        fullWidth
        size="xs"
        mb="sm"
        value={scope}
        data={SCOPE_OPTIONS}
        onChange={(value) => {
          if (!isScope(value) || value === scope) return;
          void navigate({
            to: '/settings/$section',
            params: {
              section:
                value === SettingsScope.Project
                  ? SettingsSectionKey.General
                  : SettingsSectionKey.Overview,
            },
          });
        }}
      />
      {searching ? (
        <SettingsSearchResults hits={hits} active={active} onOpen={pick} />
      ) : (
        subheadRuns(scope).map((run) => (
          <Subhead
            key={run.subhead ?? ''}
            subhead={run.subhead}
            sections={run.sections}
            current={current}
          />
        ))
      )}
    </Stack>
  );
}
