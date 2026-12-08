// A reviewer's reply arrives as one string, and a model can run its closing words onto what it wrote before
// ("…changed.The diagnosis…") or part two blocks with a single newline, which Markdown draws as one paragraph.
// Both get a paragraph break before 10db stores the reply.

/** The longest reply an opinion's body holds. */
const REPLY_LIMIT = 20_000;

/**
 * Code spans, link targets and addresses, matched first so they pass as sent; then a stop with a sentence right
 * against it. A dotted chain (`System.Text.Json`) and a call (`fmt.Println(`) are names, not sentences.
 */
const RUN_ON = new RegExp(
  '(`+).*?\\1|\\]\\([^)]*\\)|https?://\\S+|' +
    '(?<=[\\p{Ll}\\p{N})\\]"\'”’`*_])(?<!\\.\\p{Lu}[\\p{L}\\p{N}_]*)([.!?])' +
    "(?=\\p{Lu}[\\p{L}'’-]*(?:[ ,;:)]|[.!?](?!\\S)|$)|`)",
  'gu',
);

/** A line a paragraph break would cut apart: a list item, heading, quote, table row or indented line. */
const ONE_BLOCK_LINE = /^(?:\s|[-*+] |\d+[.)] |#|>|\|)/;

/** A line that ends a sentence, and one that starts one. */
const SENTENCE_ENDS = /[.!?]["'”’)\]*_`]*\s*$/;
const SENTENCE_STARTS = /^(?:\p{Lu}|`|\*\*)/u;

/** A line that opens or closes a fenced block, with its marks and what follows them. */
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** The reply as 10db stores it: sentences and blocks parted outside code, within the limit. */
export function storedReply(sent: string): string {
  const stored: string[] = [];
  let fence: string | null = null;
  let afterSentence = false;
  for (const line of sent.split('\n')) {
    const [, marks, rest] = FENCE.exec(line) ?? [];
    if (fence !== null || marks !== undefined) {
      if (fence === null) fence = marks ?? null;
      else if (marks?.startsWith(fence) && rest?.trim() === '') fence = null;
      stored.push(line);
      afterSentence = false;
      continue;
    }
    const oneBlock = ONE_BLOCK_LINE.test(line);
    if (afterSentence && !oneBlock && SENTENCE_STARTS.test(line)) stored.push('');
    const gap = oneBlock ? ' ' : '\n\n';
    stored.push(
      line.replace(RUN_ON, (match: string, _ticks: string, stop: string | undefined) =>
        stop === undefined ? match : `${stop}${gap}`,
      ),
    );
    afterSentence = !oneBlock && SENTENCE_ENDS.test(line);
  }
  return stored.join('\n').slice(0, REPLY_LIMIT);
}
