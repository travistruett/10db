// A reviewer's reply arrives as one string, and a model can run its closing words onto what it wrote before
// ("…changed.The diagnosis…") or part two blocks with a single newline, which Markdown draws as one paragraph.
// Both get a paragraph break before 10db stores the reply.

/** The longest reply an opinion's body holds. */
const REPLY_LIMIT = 20_000;

// A backtick can't be escaped inside a raw template read as a Unicode pattern, so it is put in by name.
const TICK = '`';

/** Code spans, link targets and addresses: matched first, so they pass as sent. */
const AS_SENT = String.raw`(${TICK}+).*?\1|\]\([^)]*\)|https?://\S+`;

/** The opening of a bold run, told from the close of one by the mark that ends it. */
const BOLD = String.raw`\*\*\p{Lu}(?:[^*]*[^\s*])?\*\*`;

/**
 * A stop after a word, with the next sentence right against it. A dotted chain (`System.Text.Json`) and a call
 * (`fmt.Println(`) are names, not sentences.
 */
const AFTER_WORD =
  String.raw`(?<=[\p{Ll}\p{N})\]"'”’${TICK}*_])(?<!\.\p{Lu}[\p{L}\p{N}_]*)` +
  String.raw`(?=[.!?](?:\p{Lu}[\p{L}'’-]*(?:[ ,;:)]|[.!?](?!\S)|$)|${TICK}|${BOLD}))`;

/** The same after an acronym (`CI.The`), where only a plain word counts, so `ASP.NET` stays whole. */
const AFTER_ACRONYM = String.raw`(?<=\p{Lu}{2})(?=[.!?](?:\p{Lu}\p{Ll}|[AI] |${BOLD}))`;

const RUN_ON = new RegExp(`${AS_SENT}|(?:${AFTER_WORD}|${AFTER_ACRONYM})([.!?])`, 'gu');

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
