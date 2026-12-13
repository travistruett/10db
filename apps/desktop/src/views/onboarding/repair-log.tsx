import { Button, Stack } from '@mantine/core';
import { useState } from 'react';
import { ToolRow } from '../../conversation/tool-row';
import { foldedSteps } from './repair-words';

/** How many of the latest steps show before Show All. */
const LATEST = 5;

/**
 * The setup session's steps as the conversation words them ("Edited `AGENTS.md`", "Committed"), a run of the
 * same one folded with its count, the latest few first and the rest behind Show All.
 */
export function RepairLog({ steps }: { readonly steps: readonly string[] }) {
  const [all, setAll] = useState(false);
  const folded = foldedSteps(steps);
  const shown = all ? folded : folded.slice(-LATEST);
  return (
    <Stack gap={0} aria-label="Recent steps of the setup session">
      {shown.map((step, index) => (
        <ToolRow
          key={`${String(folded.length - shown.length + index)}:${step.verb}:${step.target ?? ''}`}
          icon={step.icon}
          // The count follows the words it counts, not the row's far edge.
          verb={
            step.target === null && step.count > 1
              ? `${step.verb} ×${String(step.count)}`
              : step.verb
          }
          target={
            step.target !== null && step.count > 1
              ? `${step.target} ×${String(step.count)}`
              : step.target
          }
          meta={null}
          name={
            step.count > 1
              ? `${step.verb} ${step.target ?? ''}, ${String(step.count)} times`.replace('  ', ' ')
              : `${step.verb} ${step.target ?? ''}`.trim()
          }
          running={false}
          open={false}
          onToggle={() => undefined}
          openable={false}
          wrap
        />
      ))}
      {folded.length > LATEST ? (
        <Button
          variant="subtle"
          size="compact-xs"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            setAll(!all);
          }}
        >
          {all ? 'Show Fewer' : `Show All ${String(folded.length)}`}
        </Button>
      ) : null}
    </Stack>
  );
}
