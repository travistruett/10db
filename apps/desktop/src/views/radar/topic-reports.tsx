import { ResearchRunState, type ResearchRunDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { fromNow, useNow } from '../../shell/relative';
import { ReportRows } from './report-lists';
import { firstSentence } from './run-words';

/** What a report leads with and the line's rest: a filed one's first sentence, then what follows it. */
function reportWords(run: ResearchRunDto): { headline: string; rest: string } {
  if (run.state === ResearchRunState.Queued || run.state === ResearchRunState.Running)
    return { headline: 'No report yet', rest: '' };
  if (run.brief === null) return { headline: 'No report', rest: run.error ?? '' };
  const headline = firstSentence(run.brief);
  return { headline, rest: run.brief.trim().slice(headline.length).trim() };
}

/** A topic's reports, newest first, as Home lists them; its name goes unsaid, being the page's. */
export function TopicReports({ runs }: { readonly runs: readonly ResearchRunDto[] }) {
  const now = useNow();
  if (runs.length === 0)
    return (
      <Text size="sm" c="dimmed">
        No reports yet. Run Now makes the first.
      </Text>
    );
  const rows = runs.map((run) => {
    const { headline, rest } = reportWords(run);
    return { run, headline, meta: [fromNow(run.startedAt, now), ...(rest === '' ? [] : [rest])] };
  });
  return <ReportRows rows={rows} />;
}
