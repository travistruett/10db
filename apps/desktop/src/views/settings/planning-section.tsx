import type { ProjectDto } from '@10db/contracts';
import { Stack } from '@mantine/core';
import { BuilderChecksSetting } from './builder-checks-setting';
import { SettingsCard } from './setting-row';
import { FrictionLogSetting } from './friction-log-setting';
import { OneWayPathsSetting } from './one-way-paths-setting';
import { ShapeJevNeedsAccount, ShapeJevSetting } from './shape-jev-setting';
import { SmallProposalLimitSetting } from './small-proposal-limit-setting';

/** How Plan treats a project's work before a lane starts it, who checks it, and the work 10db proposes for itself. */
export function PlanningSection({ project }: { readonly project: ProjectDto }) {
  return (
    <Stack gap="xl">
      <ShapeJevNeedsAccount />
      <SettingsCard>
        <ShapeJevSetting project={project} />
        <OneWayPathsSetting project={project} />
        <BuilderChecksSetting project={project} />
        <SmallProposalLimitSetting project={project} />
        <FrictionLogSetting project={project} />
      </SettingsCard>
    </Stack>
  );
}
