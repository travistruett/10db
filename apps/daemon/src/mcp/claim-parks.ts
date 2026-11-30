import { ClaimKind, isTerminal, NotFoundError, WorkstreamId } from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getWorkstreamRow,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

/** The app setting that holds each claim a run was parked on: it holds no session while it waits. */
export const CLAIM_PARKS_KEY = 'claim_parks';

/** How long a park waits before one Inbox line names the runs and the claim. */
export const CLAIM_PARK_REPORT_MS = 60 * 60_000;

/**
 * A run whose request_claim another run's claim refused: it left its session and waits in the queue,
 * and its next launch takes the claim with its task's areas.
 */
export const ClaimPark = z.object({
  workstreamId: WorkstreamId,
  kind: z.enum(ClaimKind),
  name: z.string(),
  /** When the run first parked on this claim. */
  since: z.string(),
  /** The Inbox line for a wait past an hour was posted. */
  reported: z.boolean(),
});
export type ClaimPark = z.infer<typeof ClaimPark>;

interface ClaimRef {
  readonly kind: ClaimKind;
  readonly name: string;
}

/** Unset or unreadable reads as no parks. */
function readParks(db: DbReader): ClaimPark[] {
  const parsed = z.array(ClaimPark).safeParse(getAppSetting(db, CLAIM_PARKS_KEY));
  return parsed.success ? parsed.data : [];
}

function writeParks(w: WriteContext, parks: readonly ClaimPark[]): void {
  if (parks.length === 0) {
    deleteAppSetting(w, CLAIM_PARKS_KEY);
    return;
  }
  setAppSetting(
    w,
    CLAIM_PARKS_KEY,
    parks.map((park) => ({ ...park })),
  );
}

const isPark = (park: ClaimPark, id: WorkstreamId, claim: ClaimRef): boolean =>
  park.workstreamId === id && park.kind === claim.kind && park.name === claim.name;

/** Parks the run on the claim; a park already there keeps when it began. */
export function parkOnClaim(
  w: WriteContext,
  input: { readonly workstreamId: WorkstreamId } & ClaimRef,
): void {
  const parks = readParks(w.tx);
  if (parks.some((park) => isPark(park, input.workstreamId, input))) return;
  writeParks(w, [
    ...parks,
    {
      workstreamId: input.workstreamId,
      kind: input.kind,
      name: input.name,
      since: w.now,
      reported: false,
    },
  ]);
}

/** The claims the run is parked on. */
export function parkedClaims(db: DbReader, id: WorkstreamId): readonly ClaimPark[] {
  return readParks(db).filter((park) => park.workstreamId === id);
}

/** `parkedClaims` for many runs from one read: as the records stood when this was called. */
export function parksReader(db: DbReader): (id: WorkstreamId) => readonly ClaimPark[] {
  const parks = readParks(db);
  return (id) => parks.filter((park) => park.workstreamId === id);
}

/** The run launched holding what it was parked on. */
export function clearParks(w: WriteContext, id: WorkstreamId): void {
  const parks = readParks(w.tx);
  const kept = parks.filter((park) => park.workstreamId !== id);
  if (kept.length !== parks.length) writeParks(w, kept);
}

export function markParkReported(w: WriteContext, id: WorkstreamId, claim: ClaimRef): void {
  const parks = readParks(w.tx);
  if (!parks.some((park) => isPark(park, id, claim))) return;
  writeParks(
    w,
    parks.map((park) => (isPark(park, id, claim) ? { ...park, reported: true } : park)),
  );
}

/** A run whose row is gone, with its deleted project, has ended too. */
function ended(db: DbReader, id: WorkstreamId): boolean {
  try {
    return isTerminal(getWorkstreamRow(db, id).state);
  } catch (error) {
    if (error instanceof NotFoundError) return true;
    throw error;
  }
}

/** Drops the parks of runs that have ended. */
export function forgetEndedParks(w: WriteContext): void {
  const parks = readParks(w.tx);
  const live = parks.filter((park) => !ended(w.tx, park.workstreamId));
  if (live.length !== parks.length) writeParks(w, live);
}
