/**
 * The one reading of what holds new work on this machine, for `status` and `overview`. It decides from
 * typed fields only, never from a line's words.
 */
import { AdmissionHoldKind, StatusKind, UPDATE_WAIT_STATUS_KEY } from '@10db/contracts';
import { AdmissionView, StatusView } from './api-views';
import type { CommandDeps } from './commands';
import { read } from './detail-commands';
import { clean } from './local-paths';

/** The name of the hold an update puts on new work, and its sentence when no status line has one. */
const DRAIN = 'drain';
const DRAIN_LINE = 'An update holds new work until it installs.';

/**
 * What a status line that stops no new lanes is about: an update still to come, one account's model
 * list, or background reads of GitHub. A kind this skill doesn't know keeps its own name.
 */
const NOTICE_NAMES: Record<string, string> = {
  [StatusKind.UpdateHold]: 'update',
  [StatusKind.ModelListWait]: 'models',
  [StatusKind.GithubLimit]: 'github',
};

export async function readHolds(deps: CommandDeps) {
  const status = await read(deps, '/status', StatusView);
  const admission = await read(deps, '/admission', AdmissionView);
  return { status, admission };
}

/** The machine as printed. A null is a reading nobody took, so it never counts as idle. */
export function machineOf({ status, admission }: Awaited<ReturnType<typeof readHolds>>) {
  // An update's lines hold new work only while the admission gate says one does, and the line for one
  // that waits for a quiet moment never does.
  const isDrain = (line: StatusView['lines'][number]): boolean =>
    admission.updateHold === true &&
    line.kind === StatusKind.UpdateHold &&
    line.key !== UPDATE_WAIT_STATUS_KEY;
  const drains = status.lines.filter(isDrain).map((line) => line.line);
  // The hold starts before its line does, and an install at an idle moment has no line at all.
  if (admission.updateHold === true && drains.length === 0) drains.push(DRAIN_LINE);
  const loadBusiest =
    status.lines.find((l) => l.kind === StatusKind.AdmissionHold)?.busiest ??
    status.busy?.busiest ??
    [];
  const holds = [
    ...admission.holds.map((hold) => ({
      name: hold.kind,
      line: clean(hold.line),
      busiest: hold.kind === AdmissionHoldKind.Load ? loadBusiest : [],
    })),
    ...drains.map((line) => ({ name: DRAIN, line: clean(line), busiest: [] as string[] })),
  ];
  // An admission hold repeats in the status lines, so only the admission list says it.
  const notices = status.lines
    .filter((line) => line.kind !== StatusKind.AdmissionHold && !isDrain(line))
    .map((line) => ({ name: NOTICE_NAMES[line.kind] ?? line.kind, line: clean(line.line) }));
  const unread =
    admission.updateHold === null || admission.freeBytes === null || status.busy === null;
  return {
    scope: 'machine' as const,
    holding: holds.length > 0 || status.busy?.holding === true ? true : unread ? null : false,
    holds,
    notices,
    lanes: { running: admission.lanesRunning, cap: admission.machineLaneCap },
    disk: { freeBytes: admission.freeBytes, floorBytes: admission.diskFloorBytes },
    load:
      status.busy === null ? null : { timesLimit: status.busy.level, holding: status.busy.holding },
  };
}
