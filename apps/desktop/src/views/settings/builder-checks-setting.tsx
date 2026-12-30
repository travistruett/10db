import type { ProjectDto } from '@10db/contracts';
import { Stack, Switch, Text } from '@mantine/core';
import { usePatchProject } from '../../daemon/queries';
import { SettingRow } from './setting-row';

/** Whether new tasks ask the builder to check them once they land. Off until the builder turns it on. */
export function BuilderChecksSetting({ project }: { readonly project: ProjectDto }) {
  const patch = usePatchProject(project.id);
  return (
    <SettingRow
      label="Have Me Check Every Task"
      description="New tasks go on your QA checklist when they land."
      help="Agents check every task first, and you always get what they can't: a real device, your own account, a paid or live run. On, each new task's criteria go on your QA checklist too. Nothing waits on you, and you can change it on any task."
      below={
        patch.isError ? (
          <Text size="xs" c="red" role="alert">
            {`Couldn't save: ${patch.error.message}`}
          </Text>
        ) : undefined
      }
    >
      <Stack gap={4} align="flex-end">
        <Switch
          aria-label="Have Me Check Every Task"
          checked={project.builderChecks}
          disabled={patch.isPending}
          onChange={(event) => {
            patch.mutate({ builderChecks: event.currentTarget.checked });
          }}
        />
      </Stack>
    </SettingRow>
  );
}
