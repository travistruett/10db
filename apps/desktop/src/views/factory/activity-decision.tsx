import {
  AgentClient,
  DECISION_RULE_NAMES,
  NoticeDecider,
  type ActivityRow,
  type NoticeDecision,
} from '@10db/contracts';
import { Button, Group, Stack, Text } from '@mantine/core';
import { useAskNextTime, useUndoActivity } from '../../daemon/activity-queries';

/** The tool an agent says it runs in: its own word, which nothing checks, so it is never told as a fact. */
const SAYS_IT_IS: Readonly<Record<AgentClient, string>> = {
  [AgentClient.ClaudeCode]: 'Claude Code',
  [AgentClient.Codex]: 'Codex',
  [AgentClient.Other]: 'another tool',
};

/** Who did it, as a row says it: the rule's name, the judge and how sure it was, or an agent. */
export function decidedByText(decision: NoticeDecision): string {
  if (decision.by === NoticeDecider.Agent)
    return decision.client === null
      ? 'An agent'
      : `An agent that says it is ${SAYS_IT_IS[decision.client]}`;
  if (decision.by === NoticeDecider.Judge) {
    return `The judge, ${String(Math.round((decision.confidence ?? 0) * 100))}% sure`;
  }
  return DECISION_RULE_NAMES[decision.rule];
}

/** What a row says about taking it back; null when it can be. */
export function undoText(row: ActivityRow & { readonly decision: NoticeDecision }): string | null {
  if (row.undone) return 'Undone';
  return row.decision.undo.state === 'final' ? "Can't be undone now" : null;
}

const firstLine = (text: string): string => text.split('\n')[0] ?? '';

/** What stands under a row's line: who decided and whether it can be undone, or what the notice is about. */
export function underLine(row: ActivityRow): string {
  const { decision } = row;
  if (decision === undefined) return firstLine(row.body);
  // That it can't be undone is said where the notice opens; on a row it is most of them, so it tells nothing apart.
  const undo = undoText({ ...row, decision }) ?? 'Can be undone';
  if (decision.by !== NoticeDecider.Agent)
    return decision.undo.state === 'final' && !row.undone
      ? decidedByText(decision)
      : `${decidedByText(decision)} · ${undo}`;
  // The line has said that an agent did it. Most of what one does has no Undo here, so what it touched stands there.
  const { client } = decision;
  const says = client === null ? '' : `Says it is ${SAYS_IT_IS[client]}`;
  return [says, decision.undo.state === 'final' ? firstLine(row.body) : undo]
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * Who did what a row reports, with Undo where it can be taken back (or why it can't) and, for what 10db decided, Ask
 * Me Next Time, which turns the rule back into a card in the row's project. An agent has no rule to ask.
 */
export function ActivityDecision({
  row,
}: {
  readonly row: ActivityRow & { readonly decision: NoticeDecision };
}) {
  const undo = useUndoActivity();
  const ask = useAskNextTime();
  const refused = undo.error ?? ask.error;
  const note = undoText(row);
  const byAgent = row.decision.by === NoticeDecider.Agent;
  return (
    <Stack gap="xs" data-testid="activity-decision">
      <Text size="sm">{`${byAgent ? 'Done' : 'Decided'} by: ${decidedByText(row.decision)}`}</Text>
      <Group gap="xs">
        {note === null ? (
          <Button
            size="xs"
            variant="default"
            loading={undo.isPending}
            onClick={() => {
              undo.mutate(row.seq);
            }}
          >
            Undo
          </Button>
        ) : (
          <Text size="xs" c="dimmed">
            {note}
          </Text>
        )}
        {row.projectId === null || byAgent ? null : (
          <Button
            size="xs"
            variant="default"
            loading={ask.isPending}
            onClick={() => {
              ask.mutate({ seq: row.seq, asking: !row.asking });
            }}
          >
            {row.asking ? 'Stop Asking' : 'Ask Me Next Time'}
          </Button>
        )}
      </Group>
      {row.asking ? (
        <Text size="xs" c="dimmed">
          This rule asks in this project: its next occurrence is a card in the Inbox.
        </Text>
      ) : null}
      {refused ? (
        <Text size="xs" c="red" role="alert">
          {refused.message}
        </Text>
      ) : null}
    </Stack>
  );
}
