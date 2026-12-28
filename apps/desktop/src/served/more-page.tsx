import { Text } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { ProjectSwitcher } from '../shell/project-switcher';
import { RAIL_ICONS } from '../shell/rail-icons';
import { RAIL_ITEMS, RailSection } from '../shell/rail-items';
import { RailModeContext } from '../shell/rail-mode';
import { WorkbenchBadge } from '../shell/rail-badges';
import { useSelectedProject } from '../shell/selected-project';
import { SettingsSectionKey } from '../views/settings/sections';
import classes from './more-page.module.css';

const LABELLED = { labels: true };

function Row({ section, badge }: { readonly section: RailSection; readonly badge?: ReactNode }) {
  const Glyph = RAIL_ICONS[section];
  return (
    <>
      <Glyph size={20} stroke={1.6} aria-hidden="true" />
      <span className={classes['name']}>{RAIL_ITEMS[section].label}</span>
      {badge}
      <IconChevronRight size={16} stroke={1.6} aria-hidden="true" className={classes['go']} />
    </>
  );
}

/** Every section the bottom bar has no room for: the chosen project's, then the ones across projects. */
export function MorePage() {
  const { project } = useSelectedProject();
  const row = { className: classes['row'] ?? '' };
  return (
    <RailModeContext value={LABELLED}>
      <nav className={classes['page']} aria-label="More sections">
        <h1 className={classes['title']}>More</h1>
        <ProjectSwitcher />
        <div className={classes['group']}>
          <Link to="/goals" {...row}>
            <Row section={RailSection.Goals} />
          </Link>
          <Link to="/workbench" {...row}>
            <Row
              section={RailSection.Workbench}
              badge={project === null ? null : <WorkbenchBadge projectId={project.id} />}
            />
          </Link>
          <Link to="/knowledge" {...row}>
            <Row section={RailSection.Knowledge} />
          </Link>
          <Link to="/evals" {...row}>
            <Row section={RailSection.Evals} />
          </Link>
        </div>
        <Text size="xs" fw={600} c="dimmed" px={4} mt="lg" mb={6}>
          All projects
        </Text>
        <div className={classes['group']}>
          <Link to="/radar" {...row}>
            <Row section={RailSection.Radar} />
          </Link>
          {/* Settings opens on its list of sections. */}
          <Link
            to="/settings/$section"
            params={{ section: SettingsSectionKey.General }}
            state={{ phoneList: true }}
            {...row}
          >
            <Row section={RailSection.Settings} />
          </Link>
        </div>
      </nav>
    </RailModeContext>
  );
}
