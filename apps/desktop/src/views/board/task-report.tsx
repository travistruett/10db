import { reportOf, type WorkstreamStep } from '@10db/contracts';
import { Stack } from '@mantine/core';
import { Author } from './author';
import { BriefRow } from './brief-row';
import { CollapsedMarkdown } from './collapsed-markdown';
import { gist } from './gist';

/**
 * What the build session said last, in full as it wrote it: what it did, found and could not do. The
 * row names the phase, so a reviewer's result in Reviews is never read as the build's. It is the
 * only result a task that changed nothing has. Its text is agent output, drawn by the conversation's safe markdown. Nothing
 * when the run has no report.
 */
export function TaskReport({
  steps,
  onTop = false,
}: {
  readonly steps: readonly WorkstreamStep[];
  /** The top of the drawer says how it begins already, so the row says who wrote it. */
  readonly onTop?: boolean;
}) {
  const report = reportOf(steps);
  if (report === null) return null;
  return (
    <BriefRow
      label="Build report"
      value={onTop ? `By ${report.personaName || 'the build session'}` : gist(report.summary)}
      opening
      testId="task-report"
    >
      <Stack gap="xs">
        <Author name={report.personaName} at={report.at} />
        <CollapsedMarkdown text={report.summary} />
      </Stack>
    </BriefRow>
  );
}
