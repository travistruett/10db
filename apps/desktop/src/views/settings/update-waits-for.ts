import {
  INSTALL_NOW_ENDS_WAIT,
  SHAPE_HOLD_WAY_OUT,
  type SelfUpdateStatusDto,
} from '@10db/contracts';
import { clockTime } from '../../shell/relative';

type MidSession = SelfUpdateStatusDto['midSession'];

/** What Install Now costs while lanes are paused, said beside the button. */
export const INSTALL_NOW_CUTS_OFF =
  'Install Now cuts off running steps; they start again first after the restart.';

/** The most running steps named before the rest are counted. */
const STEPS_SHOWN = 3;

const count = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

const joined = (parts: readonly string[]): string =>
  parts.length < 2
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`;

const quoted = (shapes: MidSession['shapes']): string =>
  shapes.map((shape) => `“${shape.title}”`).join(', ');

/** The shaping conversations that hold the update, as the clause that names them. */
function turnsIn(shapes: MidSession['shapes']): string {
  return shapes.length === 1
    ? `a turn in the shaping conversation ${quoted(shapes)}`
    : `turns in ${String(shapes.length)} shaping conversations (${quoted(shapes)})`;
}

/** The running steps by name; by count when the daemon names none of those it counts. */
function stepsClause(names: MidSession['steps'], counted: number, named: boolean): string | null {
  if (!named) {
    const n = Math.max(names.length, counted);
    return n > 0 ? count(n, 'running step', 'running steps') : null;
  }
  if (names.length === 0)
    return counted > 0 ? count(counted, 'running step', 'running steps') : null;
  const shown = names.slice(0, STEPS_SHOWN).map((name) => `“${name}”`);
  const more = names.length - shown.length;
  const listed = more > 0 ? `${shown.join(', ')} and ${String(more)} more` : joined(shown);
  return `the running ${names.length === 1 ? 'step' : 'steps'} ${listed}`;
}

/**
 * The work the update waits for, one clause per kind, so the builder knows where to look. Only the
 * lanes and gates are running steps, the ones the Board shows; a batch being cut or shipped, a
 * delivery job and a shaping turn are counted in `working` too and each is named for what it is.
 */
function workClauses(midSession: MidSession, named = true): string[] {
  const { working, steps, batches, jobs, shapes } = midSession;
  return [
    stepsClause(steps, working - batches - jobs - shapes.length, named),
    batches > 0
      ? count(batches, 'batch being cut or shipped', 'batches being cut or shipped')
      : null,
    jobs > 0 ? count(jobs, 'delivery job', 'delivery jobs') : null,
    shapes.length > 0 ? turnsIn(shapes) : null,
  ].filter((part) => part !== null);
}

/**
 * What an available update waits for, so a lane stuck behind it can be found: the work it lets
 * finish, each kind by name (running steps, batches, delivery jobs, shaping turns), and the lanes
 * parked on a card, which hold it only until the drain begins.
 */
export function updateWaitsFor(data: SelfUpdateStatusDto, named = true): string {
  const { waitingOnCard, shapes } = data.midSession;
  const work = workClauses(data.midSession, named);
  if (data.draining) {
    let running: string;
    if (work.length === 0) running = 'Nothing is left running, so it installs on the next check.';
    else if (work.length === 1 && shapes.length > 0)
      running = `It is waiting only for ${turnsIn(shapes)} to finish. No lane is running: lanes stay paused until it ends. ${SHAPE_HOLD_WAY_OUT}`;
    else running = `It is waiting for ${joined(work)} to finish.`;
    if (work.length > 0) running = `${running} ${INSTALL_NOW_ENDS_WAIT}.`;
    if (waitingOnCard === 0) return running;
    return `${running} Lanes waiting on a card (${String(waitingOnCard)}) do not hold it: after the restart each waits on its card again and resumes when you answer.`;
  }
  if (work.length === 0 && waitingOnCard === 0) return '';
  const holding = [
    ...work,
    waitingOnCard > 0
      ? `${count(waitingOnCard, 'lane', 'lanes')} waiting on a card (answer it, or it stops holding the update once lanes pause)`
      : null,
  ].filter((part) => part !== null);
  return `Waiting on ${joined(holding)}.`;
}

/** When a waiting update stops waiting and pauses new work, as a time of day; null when it is not waiting. */
export function updateDeadline(data: SelfUpdateStatusDto): string | null {
  if (data.waitingSince === null) return null;
  return clockTime(Date.parse(data.waitingSince) + data.waitMinutes * 60_000);
}
