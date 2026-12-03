import type { ProjectViewDto, ResearchRunDto } from '@10db/contracts';
import { Button, Menu, Text } from '@mantine/core';
import { IconChevronDown, IconMessages } from '@tabler/icons-react';
import { useDiscussReport } from '../../daemon/radar-queries';
import { useOpenSessionNotice } from '../sessions/open-session';
import { useOpenDiscussion } from './report-discussion';
import { ProjectItems } from './finding-actions';
import { readProjects } from './finding-projects';

/** Opens a chat about the whole report beside it; a project menu asks which when the run read several. */
export function DiscussReport({
  run,
  projects,
}: {
  readonly run: ResearchRunDto;
  /** Every active project. */
  readonly projects: readonly ProjectViewDto[];
}) {
  const discuss = useDiscussReport(run.id);
  const { open, notice } = useOpenSessionNotice();
  const dock = useOpenDiscussion();
  const read = readProjects(run, projects);
  const discussIn = (project: ProjectViewDto | null): void => {
    discuss.mutate(project?.id ?? null, {
      onSuccess: ({ chatId }) => {
        if (dock === null) open(chatId);
        else dock(chatId, 'report');
      },
    });
  };
  const icon = <IconMessages size={16} stroke={1.5} aria-hidden />;
  return (
    <>
      {discuss.isError ? (
        <Text size="xs" c="red" role="alert">
          {`Couldn't start the discussion: ${discuss.error.message}`}
        </Text>
      ) : null}
      {notice}
      {read.length > 1 ? (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <Button
              variant="default"
              loading={discuss.isPending}
              leftSection={icon}
              rightSection={<IconChevronDown size={14} aria-hidden />}
            >
              Discuss Report
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <ProjectItems projects={read} onPick={discussIn} />
          </Menu.Dropdown>
        </Menu>
      ) : (
        <Button
          variant="default"
          loading={discuss.isPending}
          leftSection={icon}
          onClick={() => {
            discussIn(null);
          }}
        >
          Discuss Report
        </Button>
      )}
    </>
  );
}
