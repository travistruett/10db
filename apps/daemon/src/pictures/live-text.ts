import { LIVE_BOXES_MAX, type LiveBox } from '@10db/contracts';

// Live text: what a page shows that is data or the clock (a count, a date, a greeting, a status), not a change
// the task made. A page declares a region live (role timer or marquee, a <time>, or `data-10db-live`); text
// that merely looks live (a number, a date word, a greeting) is found by pattern. Both are set aside by the
// verdict: their pixels are masked and their changed words are not a change.

/** The longest text a box keeps, in characters. */
const BOX_TEXT_MAX = 200;
/** Two boxes of one live text pair when they overlap or lie this close, in pixels. */
const PAIR_DISTANCE = 32;

const GREETING = /\bgood\s+(?:morning|afternoon|evening|night)\b/g;
const RELATIVE = /\b(?:today|yesterday|tomorrow|just now)\b/g;
const WEEKDAYS =
  /\b(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/g;
const MONTHS =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/g;

/** What an element's own text must match to be a live-text candidate: a digit or any word `liveForm` normalises. */
const CANDIDATE = String.raw`\d|${WEEKDAYS.source}|${MONTHS.source}|\bgood\s+(?:morning|afternoon|evening|night)\b|\b(?:today|yesterday|tomorrow|just now)\b`;

/**
 * Runs in the page: the document's live-text boxes in document coordinates, declared-live elements first and
 * then each element whose own text matches a candidate pattern, at most `LIVE_BOXES_MAX` of them. 10db's own
 * fixed script; it never takes code from the page, the project or an agent.
 */
export const LIVE_TEXT_SCRIPT = String.raw`(() => {
  const max = ${String(LIVE_BOXES_MAX)};
  const textMax = ${String(BOX_TEXT_MAX)};
  const candidate = new RegExp(${JSON.stringify(CANDIDATE)}, 'i');
  const skipped = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'HEAD', 'TEMPLATE', 'TITLE']);
  const boxes = [];
  const seen = new Set();
  const clean = (t) => t.replace(/\s+/g, ' ').trim().slice(0, textMax);
  const rect = (r, text, declared) => ({ x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height, text, declared });
  const box = (el, text, declared) => rect(el.getBoundingClientRect(), text, declared);
  const ownBox = (nodes, text) => {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const node of nodes) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        left = Math.min(left, r.left); top = Math.min(top, r.top);
        right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
      }
    }
    return right < left ? null : rect({ left, top, width: right - left, height: bottom - top }, text, false);
  };
  for (const el of document.querySelectorAll('[role="timer"], [role="marquee"], time, [data-10db-live]')) {
    if (boxes.length >= max) break;
    seen.add(el);
    boxes.push(box(el, clean(el.textContent || ''), true));
  }
  let visited = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (boxes.length >= max || visited > 50000) break;
    visited += 1;
    if (seen.has(el) || skipped.has(el.tagName) || el instanceof SVGElement) continue;
    const nodes = [];
    let own = '';
    for (const node of el.childNodes) if (node.nodeType === 3) { own += node.nodeValue; nodes.push(node); }
    own = clean(own);
    if (own === '' || !candidate.test(own)) continue;
    const found = ownBox(nodes, own);
    if (found !== null) boxes.push(found);
  }
  return boxes;
})()`;

/** A rectangle of a page, in pixels, that the verdict does not compare. */
export interface LiveMask {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Stand-ins `liveForm` writes for live words, from the private-use block so no page text contains one. */
const Mark = {
  Greeting: '',
  Weekday: '',
  Month: '',
  Number: '',
  Meridiem: '',
  Relative: '',
} as const;
const MARKED = /[-]/;

/** A count's noun in its singular, so "1 task" and "2 tasks", "1 entry" and "3 entries" are one form. */
function singular(noun: string): string {
  if (noun.endsWith('ies') && noun.length > 4) return `${noun.slice(0, -3)}y`;
  if (/(?:ch|sh|ss|x|z)es$/.test(noun)) return noun.slice(0, -2);
  if (noun.endsWith('s') && !/(?:ss|us|is)$/.test(noun)) return noun.slice(0, -1);
  return noun;
}

/**
 * A line of text with its live words replaced by stand-ins and its case folded: two lines with the same form
 * differ only in a number, a date word, a greeting, a meridiem, a relative word or a count's noun in singular or plural. English only.
 */
export function liveForm(text: string): string {
  return text
    .toLowerCase()
    .replace(GREETING, Mark.Greeting)
    .replace(WEEKDAYS, Mark.Weekday)
    .replace(MONTHS, Mark.Month)
    .replace(/\d+(?:[,.:]\d+)*/g, Mark.Number)
    .replace(/\b(?:am|pm)\b/g, Mark.Meridiem)
    .replace(RELATIVE, Mark.Relative)
    .replace(
      new RegExp(`(${Mark.Number}\\s*)([a-z]+)\\b`, 'g'),
      (_, head: string, noun: string) => `${head}${singular(noun)}`,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

const TOKENS = new RegExp(
  `${GREETING.source}|${WEEKDAYS.source}|${MONTHS.source}|\\d+(?:[,.:]\\d+)*|\\b(?:am|pm)\\b|${RELATIVE.source}`,
  'g',
);

/** The live words of a text in order (numbers, dates, weekdays, meridiems, relative words, greetings), case folded. */
const liveTokens = (text: string): string => (text.toLowerCase().match(TOKENS) ?? []).join('|');

/** Two texts that differ only in live words: their forms are equal and their live words (not a wording around them) differ. */
function liveTexts(a: string, b: string): boolean {
  if (a === b) return false;
  const form = liveForm(a);
  return MARKED.test(form) && form === liveForm(b) && liveTokens(a) !== liveTokens(b);
}

/** Whether a removed line and an added line are one live line changing (751 tasks, 753 tasks). */
export function liveLinePair(removed: string, added: string): boolean {
  return liveTexts(removed, added);
}

const usable = (box: LiveBox): boolean => box.width > 0 && box.height > 0;
const maskOf = (box: LiveBox): LiveMask => ({
  x: box.x,
  y: box.y,
  width: box.width,
  height: box.height,
});
const near = (a: LiveBox, b: LiveBox): boolean =>
  a.x < b.x + b.width + PAIR_DISTANCE &&
  b.x < a.x + a.width + PAIR_DISTANCE &&
  a.y < b.y + b.height + PAIR_DISTANCE &&
  b.y < a.y + a.height + PAIR_DISTANCE;

/**
 * The rectangles of two shots the pixel compare skips: every declared-live box of either, and each before box
 * and after box that are one live text changing (equal forms, different texts) lying within 32 px of each other.
 */
export function liveMasks(before: readonly LiveBox[], after: readonly LiveBox[]): LiveMask[] {
  const masked = new Set<LiveBox>();
  for (const box of [...before, ...after]) if (box.declared && usable(box)) masked.add(box);
  const candidates = (boxes: readonly LiveBox[]): LiveBox[] =>
    boxes.filter((b) => !b.declared && usable(b) && MARKED.test(liveForm(b.text)));
  const afterBoxes = candidates(after);
  for (const b of candidates(before))
    for (const a of afterBoxes)
      if (liveTexts(b.text, a.text) && near(b, a)) {
        masked.add(b);
        masked.add(a);
      }
  return [...masked].map(maskOf);
}

/** The texts of a shot's declared-live boxes, stripped from its aria snapshot's accessible names before diffing. */
export function declaredTexts(boxes: readonly LiveBox[]): string[] {
  return [...new Set(boxes.filter((b) => b.declared && b.text !== '').map((b) => b.text))];
}
