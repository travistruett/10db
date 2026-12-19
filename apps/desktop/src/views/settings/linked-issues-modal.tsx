import type { LinearReadCheckDto, ProjectId } from '@10db/contracts';
import { Alert, Loader, Modal, ScrollArea, Stack, Table, Text, TextInput } from '@mantine/core';
import { useState } from 'react';
import { useLinkedIssuesCheck } from '../../daemon/linear-queries';

/** The tallest the list grows before it scrolls: a project can have hundreds of linked issues. */
const LIST_MAX_HEIGHT = 360;
/** The fewest issues worth a filter box. */
const FILTER_FROM = 10;

const byKey = new Intl.Collator('en', { numeric: true });

/** The linked issues as rows, the ones Linear didn't return first, then by key. */
function rowsOf(result: LinearReadCheckDto) {
  return result.links
    .map((link) => ({
      taskId: link.taskId,
      key: link.issue?.identifier ?? link.key,
      status: link.issue?.state.name ?? null,
    }))
    .sort(
      (a, b) =>
        Number(a.status !== null) - Number(b.status !== null) || byKey.compare(a.key, b.key),
    );
}

function summary(total: number, missing: number): string {
  if (total === 0) return 'No task here is linked to an issue yet.';
  const issues = total === 1 ? 'linked issue' : 'linked issues';
  if (missing === 0) return `All ${String(total)} ${issues} found.`;
  return `${String(missing)} of ${String(total)} ${issues} not found. The key may not cover their team.`;
}

function Result({ result }: { readonly result: LinearReadCheckDto }) {
  const [filter, setFilter] = useState('');
  const rows = rowsOf(result);
  const missing = rows.filter((row) => row.status === null).length;
  const wanted = filter.trim().toLowerCase();
  const shown = rows.filter((row) =>
    `${row.key} ${row.status ?? 'not found'}`.toLowerCase().includes(wanted),
  );
  if (result.teams.length === 0) return <Text size="sm">This key can’t see any teams.</Text>;
  return (
    <Stack gap="sm">
      <Text size="sm">{summary(rows.length, missing)}</Text>
      {rows.length < FILTER_FROM ? null : (
        <TextInput
          aria-label="Filter Linked Issues"
          placeholder="Filter by issue or status"
          size="xs"
          value={filter}
          onChange={(event) => {
            setFilter(event.currentTarget.value);
          }}
        />
      )}
      {rows.length === 0 ? null : shown.length === 0 ? (
        <Text size="sm" c="dimmed">
          No issue matches.
        </Text>
      ) : (
        <ScrollArea.Autosize mah={LIST_MAX_HEIGHT}>
          <Table striped stickyHeader aria-label="Linked Issues">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Issue</Table.Th>
                <Table.Th>Status in Linear</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shown.map((row) => (
                <Table.Tr key={row.taskId}>
                  <Table.Td>{row.key}</Table.Td>
                  <Table.Td {...(row.status === null ? { c: 'yellow' } : {})}>
                    {row.status ?? 'Not found'}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea.Autosize>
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

/** A live check of the project's key against every linked issue. It changes nothing. */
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
