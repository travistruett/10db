import { ResearchTrigger, TopicEvery, type ResearchTopicDto } from '@10db/contracts';
import { getDecision, topicHistory, type DbReader } from '@10db/db';
import { untrustedBlock } from './finding-text';
import { releaseLine } from './release-check';

// What a topic's run is told on top of any Radar run: the builder's brief for the topic, and what its earlier
// reports found, so it reports only what changed. The brief is the builder's own words. Earlier claims, findings
// and the reasons recorded against them come from research output and go inside the untrusted fence.

/** A decision's reason; empty when the decision can no longer be read. */
function rationaleOf(db: DbReader, id: Parameters<typeof getDecision>[1]): string {
  try {
    return getDecision(db, id).rationale;
  } catch {
    return '';
  }
}

/** The most of each kind of earlier finding a run is shown. */
const FINDINGS_SHOWN = 30;

type TopicBrief = Pick<
  ResearchTopicDto,
  'name' | 'objective' | 'measures' | 'exclusions' | 'sources' | 'reads'
>;

const list = (heading: string, items: readonly string[]): string[] =>
  items.length === 0 ? [] : [`${heading}:`, ...items.map((item) => `- ${item}`)];

/**
 * The line that names the release a scheduled on-release run was started for, outside the untrusted fence. The
 * topic's `releaseFrom` and `releaseSeen` are written as the run starts, so they are the range the run was told of; a run the builder
 * started by hand names no release.
 */
export function releaseLines(
  run: { readonly trigger: ResearchTrigger },
  topic: Pick<ResearchTopicDto, 'rhythm' | 'releaseSeen'> & { readonly releaseFrom: string | null },
): string[] {
  const rhythm = topic.rhythm;
  if (
    run.trigger !== ResearchTrigger.Scheduled ||
    rhythm?.every !== TopicEvery.OnRelease ||
    topic.releaseSeen === null ||
    topic.releaseFrom === null
  )
    return [];
  return [releaseLine(rhythm.release, topic.releaseFrom, topic.releaseSeen)];
}

/** The topic's brief as the run reads it: what the builder wants to be true, and the bounds of the check. */
export function topicBriefText(topic: TopicBrief): string {
  return [
    `## This topic: ${topic.name === '' ? 'untitled' : topic.name}`,
    `What the builder wants to be true: ${topic.objective}`,
    ...list('Measures (how the builder will know)', topic.measures),
    ...list('Leave these alone', topic.exclusions),
    ...list(
      'Sources to read first (a primary source is a document you may rely on; a lead is a place to look)',
      topic.sources.map((s) => `${s.kind}: ${s.url}`),
    ),
    ...(topic.reads.length === 0
      ? []
      : ["The projects' baselines below include these files, so start from them."]),
  ].join('\n');
}

/**
 * What earlier reports of the topic found, and the rule to report only what changed. Empty history says so, so
 * a first run reports in full.
 */
export function topicHistoryText(db: DbReader, topic: Pick<ResearchTopicDto, 'id'>): string {
  const history = topicHistory(db, topic.id);
  const rule =
    'Report only what changed since the last report. Do not repeat a finding already listed below as a claim, a Watch item or a thing the builder is not doing, unless something new changes it. When nothing new applies, file an empty findings list and say in the brief that nothing changed.';
  if (history.claims.length === 0 && history.watching.length === 0 && history.notDoing.length === 0)
    return `## What earlier reports found\n\nThis is the first report of the topic, so report in full. ${rule}`;
  const body = [
    ...list(
      'Claims the last report relied on',
      history.claims.slice(0, 100).map((c) => `${c.claim} (${c.url}, seen ${c.seenAt})`),
    ),
    ...list(
      'Watch items still open',
      history.watching.slice(0, FINDINGS_SHOWN).map((f) => `${f.title}: ${f.whatChanged}`),
    ),
    ...list(
      'Findings the builder decided not to do',
      history.notDoing.slice(0, FINDINGS_SHOWN).map((f) => {
        const why = f.decisionId === null ? '' : rationaleOf(db, f.decisionId);
        return [
          f.title,
          why === '' ? '' : `reason: ${why}`,
          f.reopenWhen === null ? '' : `raise again when: ${f.reopenWhen}`,
        ]
          .filter((part) => part !== '')
          .join(' | ');
      }),
    ),
  ].join('\n');
  return `## What earlier reports found\n\n${rule}\n\n${untrustedBlock(body)}`;
}
