import type { FindingSource, ResearchFindingDto } from '@10db/contracts';
import { Box, Stack, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { Markdown } from '../../conversation';
import classes from './finding-body.module.css';
import { FindingSources } from './finding-sources';

/** Under this width the grid becomes one column, in reading order. */
const NARROW_PX = 528;

function Cell({ label, text }: { readonly label: string; readonly text: string }) {
  return (
    <div className={classes['cell']}>
      <div className={classes['label']}>{label}</div>
      <div className={classes['text']}>
        <Markdown text={text} />
      </div>
    </div>
  );
}

/**
 * What a finding says, in the order the report reads: what changed and where it touches, then what you get
 * if you do it and if you don't, the next step and the sources. The Act card and an opened row share it.
 */
export function FindingBody({
  finding,
  touchesLabel,
  onOpenRecord,
}: {
  readonly finding: ResearchFindingDto;
  /** "Where it touches acme-web", or "Where it touches your projects". */
  readonly touchesLabel: string;
  readonly onOpenRecord: (record: RecordRef, label: string) => void;
}) {
  const { ref, width } = useElementSize();
  const sources: readonly FindingSource[] = finding.sources;
  return (
    <Stack gap="md">
      <Box
        ref={ref}
        className={classes['grid']}
        {...(width > 0 && width < NARROW_PX ? { 'data-narrow': '' } : {})}
      >
        <Cell label="What changed" text={finding.whatChanged} />
        <Cell label={touchesLabel} text={finding.whereItTouches} />
        <Cell label="If you do it" text={finding.ifYouDo} />
        <Cell label="If you don't" text={finding.ifYouDont} />
      </Box>
      <Box>
        <Text fz={13} fw={600}>
          Next step
        </Text>
        <div className={classes['text']}>
          <Markdown text={finding.nextStep} />
        </div>
      </Box>
      <FindingSources sources={sources} onOpenRecord={onOpenRecord} />
    </Stack>
  );
}
