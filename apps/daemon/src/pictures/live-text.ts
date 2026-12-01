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

/** The most of a page one declared or paired box may cover, as a share of its area; a larger one is dropped. */
const BOX_AREA_MAX = 0.25;
/** The most of a page all masks together may cover, as a share of its area; past it no mask applies. */
const MASKS_AREA_MAX = 0.3;
/** Two declared boxes are one region when their overlap is this share of the area they cover together. */
const MATCH_OVERLAP = 0.5;
/** Two boxes of one live text differ in area by at most this factor. */
const MAX_SIZE_RATIO = 2;

/** The size of the picture the masks apply to, in pixels. */
export interface MaskPage {
  readonly width: number;
  readonly height: number;
}

const usable = (box: LiveBox): boolean => box.width > 0 && box.height > 0;
const near = (a: LiveBox, b: LiveBox): boolean =>
  a.x < b.x + b.width + PAIR_DISTANCE &&
  b.x < a.x + a.width + PAIR_DISTANCE &&
  a.y < b.y + b.height + PAIR_DISTANCE &&
  b.y < a.y + a.height + PAIR_DISTANCE;

const overlapArea = (a: LiveBox, b: LiveBox): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

const areaOf = (box: LiveBox): number => box.width * box.height;

/** Whether two boxes are one region: about the same place and size, so a container or a speck inside one is not. */
const sameRegion = (a: LiveBox, b: LiveBox): boolean => {
  const both = overlapArea(a, b);
  return both >= MATCH_OVERLAP * (areaOf(a) + areaOf(b) - both);
};

/** Whether a declared box of one shot has a declared box in the other that is the same region. */
const matched = (box: LiveBox, others: readonly LiveBox[]): boolean =>
  usable(box) && others.some((o) => o.declared && usable(o) && sameRegion(box, o));

/** Whether two boxes of one live text are about the same size, so a box blown up to a container is not it. */
const similarSize = (a: LiveBox, b: LiveBox): boolean =>
  Math.max(areaOf(a), areaOf(b)) <= MAX_SIZE_RATIO * Math.min(areaOf(a), areaOf(b));

/** The area the rectangles cover together, each point counted once. */
function coveredArea(rects: readonly LiveMask[]): number {
  const xs = [...new Set(rects.flatMap((r) => [r.x, r.x + r.width]))].sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < xs.length; i += 1) {
    const [left, right] = [xs[i - 1] ?? 0, xs[i] ?? 0];
    const spans = rects
      .filter((r) => r.x < right && r.x + r.width > left)
      .map((r) => [r.y, r.y + r.height] as const)
      .sort((a, b) => a[0] - b[0]);
    let height = 0;
    let end = -Infinity;
    for (const [top, bottom] of spans) {
      height += Math.max(0, bottom - Math.max(top, end));
      end = Math.max(end, bottom);
    }
    total += height * (right - left);
  }
  return total;
}

/** A box cut to the page; null when nothing of it lies on the page. */
function clamped(box: LiveBox, page: MaskPage): LiveMask | null {
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(page.width, box.x + box.width);
  const bottom = Math.min(page.height, box.y + box.height);
  return right > left && bottom > top
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

/**
 * The rectangles of two shots the pixel compare skips: each declared-live box that has a declared box of about the
 * same place and size in the other shot (a declaration only one shot has, as a change would add, masks nothing), and each before box and
 * after box that are one live text changing (equal forms, different texts) lying within 32 px of each other.
 * Boxes are cut to the page and one over a quarter of it is dropped; when all together cover (each point once) over 30% of the
 * page, none applies.
 */
export function liveMasks(
  before: readonly LiveBox[],
  after: readonly LiveBox[],
  page: MaskPage,
): LiveMask[] {
  const masked = new Set<LiveBox>();
  for (const box of before) if (matched(box, after)) masked.add(box);
  for (const box of after) if (matched(box, before)) masked.add(box);
  const candidates = (boxes: readonly LiveBox[]): LiveBox[] =>
    boxes.filter((b) => !b.declared && usable(b) && MARKED.test(liveForm(b.text)));
  const afterBoxes = candidates(after);
  for (const b of candidates(before))
    for (const a of afterBoxes)
      if (liveTexts(b.text, a.text) && near(b, a) && similarSize(b, a)) {
        masked.add(b);
        masked.add(a);
      }
  const pageArea = page.width * page.height;
  const masks = [...masked]
    .map((b) => clamped(b, page))
    .filter((m): m is LiveMask => m !== null && m.width * m.height <= BOX_AREA_MAX * pageArea);
  return coveredArea(masks) > MASKS_AREA_MAX * pageArea ? [] : masks;
}

/**
 * The texts of a shot's declared-live boxes that also have a declared box in the other shot, stripped from its
 * aria snapshot's accessible names before diffing: a text only one shot declares is not set aside.
 */
export function declaredTexts(boxes: readonly LiveBox[], other: readonly LiveBox[]): string[] {
  return [
    ...new Set(
      boxes.filter((b) => b.declared && b.text !== '' && matched(b, other)).map((b) => b.text),
    ),
  ];
}
