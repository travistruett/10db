import { ResearchRunId } from '@10db/contracts';
import { rememberedIds } from './remembered-ids';

// The reports the builder has opened: "New" marks the ones not among them.

const seen = rememberedIds('tendb.radar.seen', ResearchRunId);

export function markReportSeen(id: ResearchRunId): void {
  if (!seen.has(id)) seen.set(id, true);
}

export function useSeenReports(): ReadonlySet<ResearchRunId> {
  return seen.useIds();
}
