import { Alert, Skeleton } from '@mantine/core';
import { IconListDetails } from '@tabler/icons-react';
import { useProjects } from '../../../daemon/queries';
import { useLinearSignIns } from '../../../daemon/sign-in-queries';
import { IntegrationCard, StateText } from './integration-card';
import { LinearProjectRow, ProjectRows } from './project-rows';

/** Settings › Integrations › Linear: one row per project with its Linear switch or Connect Linear. */
export function LinearCard() {
  const linear = useLinearSignIns();
  const projects = useProjects();
  if (linear.isPending)
    return <Skeleton height={90} radius="md" role="status" aria-label="Loading Linear" />;
  const rows = linear.data?.rows ?? [];
  const list = projects.data ?? [];
  return (
    <IntegrationCard
      mark={<IconListDetails size={20} stroke={1.5} aria-hidden />}
      name="Linear"
      focusName="linear"
      help="Connect Linear sets up Linear's server for the project's account. On Codex it signs in in your browser; on Claude Code you finish with /mcp. A project's update note is on its Settings › Linear page."
    >
      {linear.isError ? (
        <Alert color="red" title="Couldn't read the Linear sign-ins">
          {linear.error.message}
        </Alert>
      ) : (
        <StateText>
          On: builds read a task's linked issue, then comment on it and move its status.
        </StateText>
      )}
      {list.length === 0 ? null : (
        <ProjectRows>
          {list.map((project) => (
            <LinearProjectRow
              key={project.id}
              project={project}
              row={rows.find((r) => r.accountId === project.accountId)}
            />
          ))}
        </ProjectRows>
      )}
    </IntegrationCard>
  );
}
