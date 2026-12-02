import type { FindingSource, ResearchFindingDto } from '@10db/contracts';
import { Accordion, Stack, Text } from '@mantine/core';
import type { RecordRef } from '../../daemon/knowledge-queries';
import { Markdown } from '../../conversation';
import classes from './finding-body.module.css';
import { FindingSources } from './finding-sources';

const Section = {
  Changed: 'changed',
  Touches: 'touches',
  TradeOffs: 'trade-offs',
  Next: 'next',
  Sources: 'sources',
} as const;

/** Every section starts open: the drawer is for reading, and a section folds when the builder wants it shorter. */
const OPEN = Object.values(Section);

function Prose({ text }: { readonly text: string }) {
  return (
    <div className={classes['text']}>
      <Markdown text={text} />
    </div>
  );
}

/** One side of the trade-off: what the builder gets by doing it, or what it costs to leave it. */
function Side({
  side,
  label,
  text,
}: {
  readonly side: 'do' | 'dont';
  readonly label: string;
  readonly text: string;
}) {
  return (
    <div className={classes['side']} data-side={side}>
      <div className={classes['sideLabel']}>{label}</div>
      <Prose text={text} />
    </div>
  );
}

/**
 * What a finding says, in the order it is read, as the app's separated accordion: what changed, where it touches
 * the project, the trade-off (if you do it, if you don't), the next step and the sources. Each section is as long
 * as its text, so a long one never stretches its neighbour.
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
  const sources: readonly FindingSource[] = finding.sources;
  return (
    <Accordion multiple variant="separated" defaultValue={[...OPEN]}>
      <Accordion.Item value={Section.Changed}>
        <Accordion.Control>
          <Text size="sm" fw={600}>
            What changed
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Prose text={finding.whatChanged} />
        </Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value={Section.Touches}>
        <Accordion.Control>
          <Text size="sm" fw={600}>
            {touchesLabel}
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Prose text={finding.whereItTouches} />
        </Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value={Section.TradeOffs}>
        <Accordion.Control>
          <Text size="sm" fw={600}>
            Trade-offs
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Stack gap="md">
            <Side side="do" label="If you do it" text={finding.ifYouDo} />
            <Side side="dont" label="If you don’t" text={finding.ifYouDont} />
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value={Section.Next}>
        <Accordion.Control>
          <Text size="sm" fw={600}>
            Next step
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <Prose text={finding.nextStep} />
        </Accordion.Panel>
      </Accordion.Item>
      {sources.length === 0 ? null : (
        <Accordion.Item value={Section.Sources}>
          <Accordion.Control>
            <Text size="sm" fw={600}>
              {`Sources · ${String(sources.length)}`}
            </Text>
          </Accordion.Control>
          <Accordion.Panel>
            <FindingSources sources={sources} onOpenRecord={onOpenRecord} />
          </Accordion.Panel>
        </Accordion.Item>
      )}
    </Accordion>
  );
}
