import type { BatchDto } from '@10db/contracts';
import { listWorkstreamPlaces } from '@10db/db';
import { CardTier } from '../inbox';
import { keepStacks, recordedStacks, removeComposeStack, type ComposeStack } from '../sandbox';
import { post, type DeliveryContext } from './context';
import type { DeliveryNotice } from './cards';

/**
 * A finished batch's lanes started compose projects of their own (a script's `E2E_COPY_PROJECT`); the
 * session's end stops their containers and leaves them and their volumes. Once the batch has landed, or
 * been closed or abandoned, no later step uses them, so each project its lanes recorded
 * (`recordedStacks`, which only the session's own checks write) goes with its containers, networks and
 * volumes. The record of a stack that goes is dropped; one that fails stays, so the next retirement
 * tries again, and the batch gets one Activity line naming what was left. Never throws, and does
 * nothing without an engine or a record, so a project without Docker pays nothing.
 */
export async function removeComposeStacks(ctx: DeliveryContext, batch: BatchDto): Promise<void> {
  const engine = ctx.composeEngine;
  if (engine === undefined) return;
  const left: string[] = [];
  try {
    for (const run of listWorkstreamPlaces(ctx.state.db, { batchId: batch.id })) {
      const recorded = recordedStacks(ctx.state.db, run.id);
      if (recorded.length === 0) continue;
      const failed: ComposeStack[] = [];
      for (const stack of recorded) {
        const result = await removeComposeStack(engine, stack);
        const fields = {
          batchId: batch.id,
          workstreamId: run.id,
          project: stack.project,
          containers: result.containers,
          networks: result.networks,
          volumes: result.volumes,
        };
        if (result.failures.length > 0) {
          failed.push(stack);
          left.push(`${stack.project}: ${result.failures.join('; ')}`);
          ctx.logger.warn(
            { ...fields, failures: result.failures },
            'a compose project a task started was not fully removed',
          );
        } else if (result.sharedName) {
          ctx.logger.info(
            fields,
            'a compose project a task started shares its name with a stack from another folder: only its own containers were removed',
          );
        } else {
          ctx.logger.info(fields, 'removed a compose project a task started');
        }
      }
      ctx.state.write((w) => {
        keepStacks(w, run.id, failed);
      });
    }
  } catch (error) {
    left.push(error instanceof Error ? error.message : String(error));
    ctx.logger.warn(
      { batchId: batch.id, err: left[left.length - 1] },
      'a task’s compose projects could not be removed',
    );
  }
  if (left.length > 0) post(ctx.inbox, batch.projectId, composeNotices.notRemoved(batch, left));
}

const composeNotices = {
  notRemoved: (batch: BatchDto, left: readonly string[]): DeliveryNotice => ({
    tier: CardTier.Notice,
    taskId: null,
    key: `compose-stacks-left:${batch.id}`,
    tone: 'warning',
    line: `Docker stacks of "${batch.title}" were not all removed`,
    body: `The task is over, but 10db could not remove everything its compose projects started:\n${left.map((line) => `- ${line}`).join('\n')}\n\nWhat failed stays recorded, and 10db tries it again when the task's work is cleaned up again.`,
  }),
};
