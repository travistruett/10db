/** The most running steps named before the rest are counted. */
const STEPS_SHOWN = 2;
/** The longest a step's title is quoted. */
const TITLE_MAX = 60;

const quoted = (title: string): string =>
  `“${title.length <= TITLE_MAX ? title : `${title.slice(0, TITLE_MAX - 1)}…`}”`;

const counted = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

const listed = (items: readonly string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;

/**
 * What a waiting update waits on, in words: the running steps by name, then the batches, delivery
 * jobs and shaping conversations that are no step. '' when none of them runs.
 */
export function updateWaitsOn(running: {
  readonly steps: readonly string[];
  readonly batches: number;
  readonly jobs: number;
  readonly shapes: readonly { readonly title: string }[];
}): string {
  const { steps, batches, jobs, shapes } = running;
  const shown = steps.slice(0, STEPS_SHOWN).map(quoted);
  const more = steps.length - shown.length;
  return [
    more > 0 ? `${shown.join(', ')} and ${String(more)} more` : listed(shown),
    batches > 0
      ? counted(batches, 'batch being cut or shipped', 'batches being cut or shipped')
      : '',
    jobs > 0 ? counted(jobs, 'delivery job', 'delivery jobs') : '',
    shapes.length > 0
      ? `the shaping ${shapes.length === 1 ? 'conversation' : 'conversations'} ${listed(shapes.map((shape) => quoted(shape.title)))}`
      : '',
  ]
    .filter((part) => part !== '')
    .join(', plus ');
}
