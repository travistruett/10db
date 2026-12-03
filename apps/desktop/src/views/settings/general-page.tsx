import type { ProjectDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { usePageGuide } from '../../shell/page-guide';
import { GeneralGuide, GENERAL_GUIDE } from './general-guide';
import { ProjectGeneralForm } from './project-general-form';
import { SettingsSectionKey } from './sections';
import { SettingsPageHeader } from './settings-page';

/** Settings › General: its header with the link to the guide, then the project's form. */
export function GeneralPage({ project }: { readonly project: ProjectDto | null }) {
  const guide = usePageGuide(GENERAL_GUIDE);
  return (
    <>
      <SettingsPageHeader
        sectionKey={SettingsSectionKey.General}
        project={project}
        guide={guide.opener}
      />
      {project ? (
        <>
          <ProjectGeneralForm key={project.id} project={project} guide={guide.opener} />
          <GeneralGuide guide={guide} project={project.name} delivery={project.delivery} />
        </>
      ) : (
        <Text c="dimmed">Create a project on the board first.</Text>
      )}
    </>
  );
}
