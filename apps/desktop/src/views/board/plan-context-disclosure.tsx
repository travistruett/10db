import type { TaskId } from '@10db/contracts';
import { Box, Group, List, Stack, Text } from '@mantine/core';
import { useTaskPlanContext } from '../../daemon/plan-record-queries';
import { AttachmentView, MockupFrame } from '../sessions/plan/attachments/attachment-view';
import { BriefRow } from './brief-row';
import { DesignCheckView } from './design-check-view';
import { AnchorBadge } from '../sessions/plan/record/anchor-badge';
import { resultStatus } from '../sessions/plan/record/anchor-status';

// A task made from a Plan shows what its lane got of it: the block as it was packed, kept when the
// lane got it, so a re-import never changes what it says the lane read, and the checks of the anchors
// it cites.

export function PlanContextDisclosure({ taskId }: { readonly taskId: TaskId }) {
  const answer = useTaskPlanContext(taskId).data;
  const context = answer?.context ?? null;
  if (answer === undefined || (context === null && answer.mockups.length === 0)) return null;
  return (
    <BriefRow
      label="Plan context"
      value={
        context === null
          ? 'Approved mock-ups'
          : `${context.ref}, revision ${String(context.revision)}`
      }
    >
      <Stack gap="xs">
        {answer.mockups.map((m) => (
          <Stack key={m.id} gap={4}>
            <Text size="xs" c="dimmed">{`Approved mock-up · ${m.key}`}</Text>
            {m.image === null ? (
              <AttachmentView
                attachment={{ kind: 'mockup', html: m.html }}
                title={`Approved mock-up ${m.key}`}
              />
            ) : (
              <MockupFrame
                source={{ kind: 'image', shapeId: m.image.shapeId, attachmentId: m.id }}
                title={`Approved mock-up ${m.key}`}
              />
            )}
          </Stack>
        ))}
        <DesignCheckView taskId={taskId} />
        {context === null ? null : answer.packed === null ? (
          <Text size="sm" c="dimmed">
            Not sent yet
          </Text>
        ) : (
          <Box
            component="pre"
            // A region the keyboard can reach, since it scrolls.
            role="region"
            tabIndex={0}
            aria-label="What the lane got"
            m={0}
            p="xs"
            fz="xs"
            ff="monospace"
            mah={360}
            style={{
              whiteSpace: 'pre-wrap',
              overflowY: 'auto',
              background: 'var(--mantine-color-default)',
              borderRadius: 'var(--mantine-radius-md)',
            }}
          >
            {answer.packed.text}
          </Box>
        )}
        {answer.checks.length === 0 ? null : (
          <List size="sm" spacing={4} listStyleType="none">
            {answer.checks.map((check) => (
              <List.Item key={`${check.entryKey}:${String(check.anchorIndex)}`}>
                <Group gap={6} wrap="nowrap">
                  <Text size="xs" ff="monospace">
                    {`${check.entryKey} · anchor ${String(check.anchorIndex + 1)}`}
                  </Text>
                  <AnchorBadge
                    status={resultStatus(check)}
                    // A check from another run than the one that got this block read another base.
                    note={
                      answer.packed !== null && check.workstreamId !== answer.packed.workstreamId
                        ? 'checked by an earlier run'
                        : null
                    }
                  />
                </Group>
              </List.Item>
            ))}
          </List>
        )}
      </Stack>
    </BriefRow>
  );
}
