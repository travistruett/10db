import { FindingVerdict, type ResearchRunDto } from '@10db/contracts';
import { HoverCard, Loader, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { useResearchRun } from '../../daemon/radar-queries';
import { isFolded } from './run-words';
import classes from './finding-counts.module.css';

/** What a report's three numbers count, in their order across a row: the findings still to decide, by verdict. */
const COUNTED = [
  { verdict: FindingVerdict.Act, heading: 'To do' },
  { verdict: FindingVerdict.Try, heading: 'To try' },
  { verdict: FindingVerdict.Watch, heading: 'To watch' },
] as const;

/** The titles a group shows on hover before it says how many more there are. */
const PEEK_ROWS = 4;

function openCount(run: ResearchRunDto, verdict: FindingVerdict): number {
  switch (verdict) {
    case FindingVerdict.Act:
      return run.openAct;
    case FindingVerdict.Try:
      return run.openTry;
    case FindingVerdict.Watch:
      return Math.max(0, run.tally.open - run.openActTry);
  }
}

/** One of the numbers: To do in the app's blue, since it is what needs the builder, and a zero dimmed. */
function FindingCount({
  run,
  verdict,
}: {
  readonly run: ResearchRunDto;
  readonly verdict: FindingVerdict;
}) {
  const count = openCount(run, verdict);
  return (
    <span className={classes['count']} data-verdict={verdict} data-zero={count === 0 || undefined}>
      {count}
    </span>
  );
}

/** The numbers' names, once above the list rather than on every row. */
export function CountHeadings() {
  return (
    <div className={classes['counts']} aria-hidden>
      {COUNTED.map(({ verdict, heading }) => (
        <span key={verdict} className={classes['heading']}>
          {heading}
        </span>
      ))}
    </div>
  );
}

/** A report's three numbers; hovering names the findings behind them. */
export function FindingCounts({ run }: { readonly run: ResearchRunDto }) {
  const [opened, setOpened] = useState(false);
  const words = COUNTED.map(
    ({ verdict, heading }) => `${String(openCount(run, verdict))} ${heading.toLowerCase()}`,
  ).join(', ');
  const none = COUNTED.every(({ verdict }) => openCount(run, verdict) === 0);
  return (
    <HoverCard
      position="bottom-end"
      width={320}
      openDelay={300}
      disabled={none}
      onOpen={() => {
        setOpened(true);
      }}
    >
      <HoverCard.Target>
        <span className={classes['counts']} role="img" aria-label={words}>
          {COUNTED.map(({ verdict }) => (
            <FindingCount key={verdict} run={run} verdict={verdict} />
          ))}
        </span>
      </HoverCard.Target>
      <HoverCard.Dropdown>{opened ? <Peek run={run} /> : null}</HoverCard.Dropdown>
    </HoverCard>
  );
}

function Peek({ run }: { readonly run: ResearchRunDto }) {
  const detail = useResearchRun(run.id);
  if (detail.error !== null)
    return (
      <Text size="xs" c="dimmed">
        Couldn’t load the findings.
      </Text>
    );
  if (detail.data === undefined || detail.data === null) return <Loader size="xs" type="dots" />;
  const open = detail.data.findings.filter((finding) => !isFolded(finding.state));
  return (
    <Stack gap="xs">
      {COUNTED.map(({ verdict, heading }) => {
        const found = open.filter((finding) => finding.verdict === verdict);
        if (found.length === 0) return null;
        return (
          <div key={verdict}>
            <Text size="xs" c="dimmed">
              {heading}
            </Text>
            {found.slice(0, PEEK_ROWS).map((finding) => (
              <Text key={finding.id} size="sm" lineClamp={2}>
                {finding.title}
              </Text>
            ))}
            {found.length > PEEK_ROWS ? (
              <Text size="xs" c="dimmed">{`and ${String(found.length - PEEK_ROWS)} more`}</Text>
            ) : null}
          </div>
        );
      })}
    </Stack>
  );
}
