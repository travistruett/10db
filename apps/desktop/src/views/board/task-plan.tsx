import { planOf, type WorkstreamStep } from '@10db/contracts';
import { Stack } from '@mantine/core';
import { Author } from './author';
import { BriefRow } from './brief-row';
import { CollapsedMarkdown } from './collapsed-markdown';
import { gist } from './gist';

/**
 * The latest plan the run recorded, from a Plan step or a build step that planned first, in full as its
 * author wrote it. Its text is agent output, drawn by the conversation's safe markdown. Nothing when the run has no plan.
 */
export function TaskPlan({ steps }: { readonly steps: readonly WorkstreamStep[] }) {
  const plan = planOf(steps);
  if (plan === null) return null;
  return (
    <BriefRow label="Plan" value={gist(plan.summary)} opening testId="task-plan">
      <Stack gap="xs">
        <Author name={plan.personaName} at={plan.at} />
        <CollapsedMarkdown text={plan.summary} />
      </Stack>
    </BriefRow>
  );
}
