import {
  AccountKind,
  FindingLens,
  FindingSize,
  FindingState,
  FindingVerdict,
  ResearchRunState,
  ResearchSearchMode,
  SetAsideReason,
  type FindingConfidence,
  type ResearchFindingDto,
  type ResearchRunDto,
  type SupportedAccountKind,
} from '@10db/contracts';
import dayjs from 'dayjs';

/** The longest a run's name is before it is cut. */
const NAME_MAX = 60;

const LINK = /^https?:\/\/\S+$/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m;
/** An input longer than this, or with this many lines, is a pasted report rather than a question. */
const QUESTION_MAX_CHARS = 300;
const QUESTION_MAX_LINES = 3;

function cut(text: string): string {
  return text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1).trimEnd()}…` : text;
}

/**
 * A one-off's name, from its input: a link shows its host and path, a pasted report its first heading
 * (else "Pasted report"), a question its first line. Cut at 60 characters.
 */
export function runName(input: string): string {
  const text = input.trim();
  if (LINK.test(text)) {
    try {
      const url = new URL(text);
      const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
      return cut(`${url.host.replace(/^www\./, '')}${path}`);
    } catch {
      return cut(text);
    }
  }
  const heading = HEADING.exec(text)?.[1];
  if (heading !== undefined) return cut(heading);
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (text.length > QUESTION_MAX_CHARS || lines.length > QUESTION_MAX_LINES) return 'Pasted report';
  return cut((lines[0] ?? text).trim());
}

/** Whether a run has a report to read: filed, or cut short after filing, with an open Act or Try finding. */
export function isReadyToRead(run: ResearchRunDto): boolean {
  return (
    (run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort) &&
    run.openActTry > 0
  );
}

/** The open findings in words: "1 to act on · 2 to try". Empty when nothing is open. */
export function openWords(run: Pick<ResearchRunDto, 'openAct' | 'openTry'>): string {
  return [
    run.openAct > 0 ? `${String(run.openAct)} to act on` : null,
    run.openTry > 0 ? `${String(run.openTry)} to try` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
}

/** A one-off's state at the end of its list row, in dim words. */
export function stateWords(run: ResearchRunDto, now: number): string {
  switch (run.state) {
    case ResearchRunState.Queued:
      return 'Waiting to start';
    case ResearchRunState.Running:
      return `Running · ${elapsed(run.startedAt, now)}`;
    case ResearchRunState.Failed:
      return 'Failed';
    case ResearchRunState.CutShort:
    case ResearchRunState.Filed:
      if (openWords(run) !== '') return openWords(run);
      if (run.state === ResearchRunState.CutShort) return 'Cut short';
      return run.tally.act + run.tally.try + run.tally.watch === 0
        ? 'Nothing to act on'
        : 'All decided';
  }
}

/** Minutes the run has gone, as "2 min", or "under a minute". */
function elapsed(from: string, now: number): string {
  const minutes = Math.floor((now - dayjs(from).valueOf()) / 60_000);
  return minutes < 1 ? 'under a minute' : `${String(minutes)} min`;
}

/** "6 min", "42 s": how long a finished run took. */
export function took(run: Pick<ResearchRunDto, 'startedAt' | 'endedAt'>): string | null {
  if (run.endedAt === null) return null;
  const seconds = Math.max(
    0,
    Math.round((dayjs(run.endedAt).valueOf() - dayjs(run.startedAt).valueOf()) / 1000),
  );
  return seconds < 90 ? `${String(seconds)} s` : `${String(Math.round(seconds / 60))} min`;
}

/** "212k tokens", or "850 tokens". */
export function tokenWords(tokens: number): string {
  return tokens >= 1000
    ? `${String(Math.round(tokens / 1000))}k tokens`
    : `${String(tokens)} tokens`;
}

/** "Mon Dec 8, 7:04". */
export function runWhen(at: string): string {
  return dayjs(at).format('ddd MMM D, h:mm');
}

/** "Dec 8". */
export function shortDate(at: string): string {
  return dayjs(at).format('MMM D');
}

export const VERDICT_LABELS: Readonly<Record<FindingVerdict, string>> = {
  [FindingVerdict.Act]: 'Act',
  [FindingVerdict.Try]: 'Try',
  [FindingVerdict.Watch]: 'Watch',
};

export const SIZE_LABELS: Readonly<Record<FindingSize, string>> = {
  [FindingSize.Small]: 'Small',
  [FindingSize.Feature]: 'Feature',
  [FindingSize.Core]: 'Core',
};

const LENS_LABELS: Readonly<Record<FindingLens, string>> = {
  [FindingLens.Ux]: 'UX',
  [FindingLens.Security]: 'Security',
  [FindingLens.Cost]: 'Cost',
  [FindingLens.Speed]: 'Speed',
  [FindingLens.Reliability]: 'Reliability',
  [FindingLens.Flow]: 'Flow',
};

const CONFIDENCE_LABELS: Readonly<Record<FindingConfidence, string>> = {
  high: 'High confidence',
  medium: 'Medium confidence',
  low: 'Low confidence',
};

/** "Feature · High confidence · Cost, Speed", with " · for acme-web" when the run read several projects. */
export function findingMeta(finding: ResearchFindingDto, forProject: string | null): string {
  return [
    SIZE_LABELS[finding.size],
    CONFIDENCE_LABELS[finding.confidence],
    finding.lenses.map((lens) => LENS_LABELS[lens]).join(', '),
    forProject === null ? '' : `for ${forProject}`,
  ]
    .filter((part) => part !== '')
    .join(' · ');
}

/** The first sentence of a text, for a task's why line. */
export function firstSentence(text: string): string {
  const match = /^.*?[.!?](?=\s|$)/s.exec(text.trim());
  return (match?.[0] ?? text).trim();
}

/** A report's one line in a list: its brief's first sentence, or why a failed run failed. */
export function runBriefLine(run: Pick<ResearchRunDto, 'state' | 'brief' | 'error'>): string {
  if (run.state === ResearchRunState.Failed) return run.error ?? '';
  return run.brief === null ? '' : firstSentence(run.brief);
}

export const SET_ASIDE_LABELS: Readonly<Record<SetAsideReason, string>> = {
  [SetAsideReason.AlreadyDecided]: 'Already decided',
  [SetAsideReason.NotInStack]: 'Not in your stack',
  [SetAsideReason.SingleSource]: 'Single source',
  [SetAsideReason.Other]: 'Other',
};

/** Whether the builder has acted on a finding, so it folds. Discussing is not deciding. */
export function isFolded(state: FindingState): boolean {
  switch (state) {
    case FindingState.Tasked:
    case FindingState.Decided:
    case FindingState.Principled:
    case FindingState.NotDoing:
    case FindingState.Watching:
      return true;
    case FindingState.Open:
    case FindingState.Discussing:
      return false;
  }
}

const ACCOUNT_WORDS: Readonly<Record<SupportedAccountKind, string>> = {
  [AccountKind.ClaudeSubscription]: 'Claude plan',
  [AccountKind.AnthropicApiKey]: 'Claude API key',
  [AccountKind.Bedrock]: 'Bedrock',
  [AccountKind.CodexSignin]: 'ChatGPT plan',
  [AccountKind.OpenRouter]: 'OpenRouter',
};

/** The account a run billed, in the words the byline uses: "Claude plan". */
export function accountWords(kind: SupportedAccountKind | undefined): string | null {
  return kind === undefined ? null : ACCOUNT_WORDS[kind];
}

/** What reach a running run has, for its byline. */
export function searchWords(mode: ResearchSearchMode): string {
  switch (mode) {
    case ResearchSearchMode.Web:
      return 'web search';
    case ResearchSearchMode.CodexLive:
      return 'live search';
    case ResearchSearchMode.FetchOnly:
      return 'fetch only';
    case ResearchSearchMode.None:
      return 'no web';
  }
}

/** A reason as a sentence: it ends in a full stop. */
export function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
