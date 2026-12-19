import type { LinearReadCheckDto, ProjectId } from '@10db/contracts';
import { Alert, Loader, Modal, Stack, Table, Text } from '@mantine/core';
import { useLinkedIssuesCheck } from '../../daemon/linear-queries';

function Result({ result }: { readonly result: LinearReadCheckDto }) {
  const missing = result.links.filter((link) => link.issue === null).length;
  const teams = result.teams.map((team) => team.name).join(', ');
  return (
    <Stack gap="sm">
      <Text size="sm">{teams === '' ? 'This key can’t see any teams.' : `Teams: ${teams}`}</Text>
      {result.links.length === 0 ? (
        <Text size="sm" c="dimmed">
          No task in this project is linked to an issue yet.
        </Text>
      ) : (
        <Table striped aria-label="Linked Issues">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Issue</Table.Th>
              <Table.Th>Status in Linear</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {result.links.map((link) => (
              <Table.Tr key={link.taskId}>
                <Table.Td>{link.issue?.identifier ?? link.key}</Table.Td>
                <Table.Td>{link.issue?.state.name ?? 'Not found'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {missing === 0 ? null : (
        <Text size="xs" c="dimmed">
          The key may not have access to the {missing === 1 ? 'issue' : 'issues'} not found.
        </Text>
      )}
    </Stack>
  );
}

function LinkedIssues({
  projectId,
  revision,
}: {
  readonly projectId: ProjectId;
  readonly revision: number;
}) {
  const check = useLinkedIssuesCheck(projectId, revision);
  if (check.isPending) return <Loader size="sm" aria-label="Checking Linear" />;
  if (check.isError || check.data === null)
    return (
      <Alert color="red" title="Couldn't check Linear">
        {check.error?.message ?? 'The key changed while 10db was checking. Check again.'}
      </Alert>
    );
  return <Result result={check.data} />;
}

/** A live check of the project's key: the teams it sees and each linked issue's status. It changes nothing. */
export function LinkedIssuesModal({
  opened,
  projectId,
  revision,
  onClose,
}: {
  readonly opened: boolean;
  readonly projectId: ProjectId;
  readonly revision: number;
  readonly onClose: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title="Linked Issues" centered>
      <LinkedIssues projectId={projectId} revision={revision} />
    </Modal>
  );
}
