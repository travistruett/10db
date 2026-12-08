// A reviewer's reply arrives as one string, and a model sometimes runs its closing words onto what it wrote
// before ("…changed.The diagnosis…"). The break is put back before 10db stores it.

/** The longest reply an opinion's body holds. */
const REPLY_LIMIT = 20_000;

// Only a word that plainly opens a sentence counts, so a name such as `React.Component` or `time.Now` is left alone.
const OPENERS =
  'A|An|Also|As|At|Because|But|Finally|For|He|Here|However|I|If|In|Instead|It|Its|My|Neither|Nothing|On|Otherwise|Our|Overall|She|So|Still|That|The|Their|There|These|They|This|Those|We|You|Your';

/** Code spans, link targets and addresses, matched first so they pass as sent; then a stop with no space after it. */
const RUN_ON = new RegExp(
  '(`+).*?\\1|\\]\\([^)]*\\)|https?://\\S+|' +
    `(?<=[\\p{Ll}\\p{N})\\]"'”’\`*_])([.!?])(?=(?:${OPENERS})[ ,'’])`,
  'gu',
);

/** A line a paragraph break would cut apart: a list item, heading, quote, table row or indented line. */
const ONE_BLOCK_LINE = /^(?:\s|[-*+] |\d+[.)] |#|>|\|)/;

/** A line that opens or closes a fenced block, with its marks and what follows them. */
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** The reply as 10db stores it: run-together sentences broken apart outside code, within the limit. */
export function storedReply(sent: string): string {
  let fence: string | null = null;
  const lines = sent.split('\n').map((line) => {
    const [, marks, rest] = FENCE.exec(line) ?? [];
    if (fence !== null) {
      if (marks?.startsWith(fence) && rest?.trim() === '') fence = null;
      return line;
    }
    if (marks !== undefined) {
      fence = marks;
      return line;
    }
    const gap = ONE_BLOCK_LINE.test(line) ? ' ' : '\n\n';
    return line.replace(RUN_ON, (match: string, _ticks: string, stop: string | undefined) =>
      stop === undefined ? match : `${stop}${gap}`,
    );
  });
  return lines.join('\n').slice(0, REPLY_LIMIT);
}
