import type { ProjectId } from '@10db/contracts';
import { Alert, Stack, Text } from '@mantine/core';
import { useMissingRepos, useSetRepoPath } from '../../daemon/data-transfer-queries';
import { PickPathButton } from './pick-path-button';

/** Says a project's repository is not where 10db has it, and takes where it is now. */
export function MissingRepoNotice({ projectId }: { readonly projectId: ProjectId }) {
  const missing = useMissingRepos().data?.find((repo) => repo.projectId === projectId);
  const repoint = useSetRepoPath(projectId);
  if (missing === undefined) return null;
  return (
    <Alert color="yellow" title={`${missing.name}'s repository isn't here`}>
      <Stack gap="xs" align="flex-start">
        <Text size="sm">
          10db has it at {missing.repoPath}, and nothing is there. Its tasks wait until you choose
          where it is now.
        </Text>
        <PickPathButton
          kind="folder"
          label="Choose New Folder"
          title={`Choose ${missing.name}'s repository`}
          submitLabel="Use This Folder"
          loading={repoint.isPending}
          onPick={(repoPath) => {
            repoint.mutate(repoPath);
          }}
        />
        {repoint.isError ? (
          <Text size="sm" c="red" role="alert">
            {repoint.error.message}
          </Text>
        ) : null}
      </Stack>
    </Alert>
  );
}
