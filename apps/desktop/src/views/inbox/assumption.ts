import { ASSUMED_OPTION_DETAIL, type InboxItemDto } from '@10db/contracts';

/** "10db went ahead on 3 questions". */
export function assumedQuestionsTitle(count: number): string {
  return `10db went ahead on ${String(count)} ${count === 1 ? 'question' : 'questions'}`;
}

/** What a run asked, the answer it went ahead with, and how to undo that. */
export interface Assumption {
  readonly question: string;
  readonly answer: string;
  /** What the answer means, in the words of its option; null when the option says nothing more. */
  readonly means: string | null;
  readonly undo: string | null;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Reads the assumption off a question's card. The detail is the daemon's JSON, so each part is checked. */
export function assumptionOf(item: InboxItemDto): Assumption {
  const answer = text(item.detail?.[ASSUMED_OPTION_DETAIL]) ?? item.recommendation ?? '';
  const topic = text(item.detail?.['askedTopic']);
  const asked = text(item.detail?.['askedQuestion']) ?? item.title;
  // The question opens with its topic, a label the sentence reads better without.
  const question =
    topic !== null && asked.startsWith(`${topic}. `) ? asked.slice(topic.length + 2) : asked;
  const option = item.options.find((o) => o.label === answer);
  return {
    question,
    answer,
    means: option?.description ?? null,
    undo: /^This run went ahead assuming .*?To undo: (.+)$/m.exec(item.body)?.[1] ?? null,
  };
}
