import {
  AGENT_OS_DETAIL,
  AgentOsDetail,
  PrincipleStatement,
  type AgentOsRow,
  type InboxItemDto,
} from '@10db/contracts';
import { Alert, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useApplyAgentOs } from '../../daemon/queries';

/** The principles a card lists as differing between agent-os and Knowledge, else null. */
export function agentOsRows(item: InboxItemDto): readonly AgentOsRow[] | null {
  const parsed = AgentOsDetail.safeParse(item.detail?.[AGENT_OS_DETAIL]);
  return parsed.success ? parsed.data.rows : null;
}

/** One principle's two versions, with the button that takes agent-os's words. */
function Row({ row }: { readonly row: AgentOsRow }) {
  const apply = useApplyAgentOs();
  const missing = row.recorded === null;
  const action = missing ? 'Add' : 'Supersede';
  // Words longer than a Knowledge record holds can't be taken until agent-os shortens them.
  const fits = PrincipleStatement.safeParse(row.statement).success;
  return (
    <Paper withBorder radius="md" p="sm" role="group" aria-label={row.topicKey}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <div>
            <Text size="sm" fw={500}>
              {row.title}
            </Text>
            <Text size="xs" c="dimmed">
              {row.topicKey}
            </Text>
          </div>
          <Button
            size="compact-sm"
            variant="light"
            aria-label={`${action} ${row.topicKey}`}
            loading={apply.isPending}
            disabled={!fits}
            onClick={() => {
              apply.mutate({ topicKey: row.topicKey, statement: row.statement });
            }}
          >
            {action}
          </Button>
        </Group>
        <Version label="agent-os" words={row.statement} />
        <Version label="10db" words={row.recorded ?? 'Missing: no record under this key.'} />
        {fits ? null : (
          <Text size="xs" c="dimmed">
            Too long for a Knowledge record. Shorten it in agent-os.
          </Text>
        )}
        {apply.isError ? (
          <Alert color="red" variant="light">
            {apply.error.message}
          </Alert>
        ) : null}
      </Stack>
    </Paper>
  );
}

function Version({ label, words }: { readonly label: string; readonly words: string }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {words}
      </Text>
    </div>
  );
}

/** agent-os's words and Knowledge's are file and record text: only ever rendered as text. */
export function AgentOsRows({ rows }: { readonly rows: readonly AgentOsRow[] }) {
  return (
    <Stack gap="xs">
      {rows.map((row) => (
        // Keyed by the words too, so a refusal about older words does not stay under newer ones.
        <Row key={`${row.topicKey}\n${row.statement}`} row={row} />
      ))}
    </Stack>
  );
}
