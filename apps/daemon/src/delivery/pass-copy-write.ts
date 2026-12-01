import { EventType, type PassId } from '@10db/contracts';
import { patchPassCopy, type PassCopyPatch, type WriteContext } from '@10db/db';

/** Writes a copy patch and tells clients, in the caller's write. */
export function writeCopy(w: WriteContext, passId: PassId, patch: PassCopyPatch): void {
  const pass = patchPassCopy(w, passId, patch);
  w.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: passId,
    data: { projectId: pass.projectId, copyState: pass.copy.state },
  });
}
