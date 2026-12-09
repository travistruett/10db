// A reviewer's reply arrives as one string, and a model can run its closing words onto what it wrote before
// ("…changed.The diagnosis…") or part two blocks with a single newline, which Markdown draws as one paragraph.
// Both get a paragraph break before 10db stores the reply. The reply is read with the parser the card draws it
// with, and only its prose is touched, so code stays as sent however it is written.

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** The longest reply an opinion's body holds. */
const REPLY_LIMIT = 20_000;

type Tree = ReturnType<typeof fromMarkdown>;
type MarkdownNode = Tree | Tree['children'][number];

/** Every node of the reply with the nodes around it, outermost first. */
function* walk(
  node: MarkdownNode,
  around: readonly MarkdownNode[] = [],
): Generator<[MarkdownNode, readonly MarkdownNode[]]> {
  yield [node, around];
  if (!('children' in node)) return;
  for (const child of node.children) yield* walk(child, [...around, node]);
}

const parse = (reply: string) =>
  walk(fromMarkdown(reply, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }));

const startOf = (node: MarkdownNode) => node.position?.start.offset ?? 0;
const endOf = (node: MarkdownNode) => node.position?.end.offset ?? 0;

const lineStartOf = (reply: string, at: number) => reply.lastIndexOf('\n', at - 1) + 1;
const lineEndOf = (reply: string, at: number) => {
  const end = reply.indexOf('\n', at);
  return end === -1 ? reply.length : end;
};

function inserted(reply: string, breaks: ReadonlyMap<number, string>): string {
  let out = '';
  let from = 0;
  for (const [at, gap] of [...breaks].sort(([a], [b]) => a - b)) {
    out += reply.slice(from, at) + gap;
    from = at;
  }
  return out + reply.slice(from);
}

/** A line that ends a sentence, and one that starts one at the margin. */
const SENTENCE_ENDS = /[.!?]["'”’)\]*_`]*\s*$/;
const SENTENCE_STARTS = /^(?:\p{Lu}|`|\*\*)/u;

/**
 * Blank lines where a single newline leaves two blocks drawn as one: between two sentences of a paragraph, after a
 * list item or quote that the next line would continue, and after a table that would take the line as a row.
 */
function partBlocks(reply: string): string {
  const breaks = new Map<number, string>();
  for (const [node, around] of parse(reply)) {
    if (node.type === 'tableRow') {
      const at = lineStartOf(reply, startOf(node));
      const line = reply.slice(at, lineEndOf(reply, at));
      if (!line.includes('|') && !/^[\s>]/.test(line)) breaks.set(at, '\n');
    }
    if (node.type !== 'text' || around.at(-1)?.type !== 'paragraph') continue;
    for (let at = startOf(node); at < endOf(node); at += 1) {
      if (reply[at] !== '\n') continue;
      const before = reply.slice(lineStartOf(reply, at), at);
      const after = reply.slice(at + 1, lineEndOf(reply, at + 1));
      if (SENTENCE_ENDS.test(before) && SENTENCE_STARTS.test(after)) breaks.set(at + 1, '\n');
    }
  }
  return inserted(reply, breaks);
}

/**
 * A stop after a word or an acronym. A dotted chain (`System.Text.Json`) is a name, so its later dots don't count.
 */
const STOP = /(?:(?<=[\p{Ll}\p{N})\]"'”’`*_])(?<!\.\p{Lu}[\p{L}\p{N}_]*)|(?<=\p{Lu}{2}))[.!?]/gu;

/** The start of a sentence set against a stop. A call (`fmt.Println(`) is a name, not a sentence. */
const NEXT = /^(?:\p{Lu}[\p{L}'’-]*(?:[ ,;:)]|[.!?](?!\S)|$)|`|\*\*\p{Lu}|["“]\p{Lu})/u;

/** The same after an acronym (`CI.The`), where only a plain word counts, so `ASP.NET` stays whole. */
const NEXT_AFTER_ACRONYM = /^(?:\p{Lu}\p{Ll}|[AI] |\*\*\p{Lu}|["“]\p{Lu})/u;

/** A mark that can close what holds a sentence: a bracket, a quote, bold or italics. */
const CLOSER = /^(?:\*\*|__|["'”’)\]*_])/;

/** Marks that open as they close, so one closes only while another is open on its line. */
const TWO_WAY = new Set(['**', '__', '*', '_', '"']);

/** Where the sentence ending at `from` really ends: past the marks that close around its stop. */
function afterClosers(line: string, from: number): number {
  let at = from;
  for (;;) {
    const mark = CLOSER.exec(line.slice(at))?.[0];
    if (mark === undefined) return at;
    // A list marker and code spans open nothing.
    const open = line
      .slice(0, at)
      .replace(/^\s*[-*+] |(`+).*?\1/g, '')
      .split(mark);
    if (TWO_WAY.has(mark) && open.length % 2 === 1) return at;
    at += mark.length;
  }
}

/** A break between two sentences run together: a paragraph in plain prose, a space inside any other block. */
function partSentences(reply: string): string {
  const prose: { from: number; to: number; gap: string }[] = [];
  for (const [node, around] of parse(reply)) {
    if (node.type !== 'text') continue;
    // A bare address is a link whose text is its target.
    const link = around.find((outer) => outer.type === 'link');
    if (link !== undefined && reply[startOf(link)] !== '[') continue;
    const plain = around.length === 2 && around[1]?.type === 'paragraph';
    prose.push({ from: startOf(node), to: endOf(node), gap: plain ? '\n\n' : ' ' });
  }
  const breaks = new Map<number, string>();
  for (const { index } of reply.matchAll(STOP)) {
    const run = prose.find(({ from, to }) => index >= from && index < to);
    if (run === undefined) continue;
    const lineStart = lineStartOf(reply, index);
    const line = reply.slice(lineStart, lineEndOf(reply, index)).trimEnd();
    const end = afterClosers(line, index - lineStart + 1);
    const next = /\p{Lu}/u.test(reply.charAt(index - 1)) ? NEXT_AFTER_ACRONYM : NEXT;
    if (next.test(line.slice(end))) breaks.set(lineStart + end, run.gap);
  }
  return inserted(reply, breaks);
}

/** The reply as 10db stores it: blocks and sentences parted outside code, within the limit. */
export function storedReply(sent: string): string {
  return partSentences(partBlocks(sent)).slice(0, REPLY_LIMIT);
}
