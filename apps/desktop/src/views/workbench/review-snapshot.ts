import type { ReviewLinkDto } from '@10db/contracts';

/** Each new share starts at version 1. The time separates different shares of the same page. */
export function snapshotLabel(link: ReviewLinkDto): string {
  const when = new Date(link.createdAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const version =
    link.liveGeneration === null ? 'Snapshot' : `Snapshot v${String(link.liveGeneration)}`;
  const later = link.hasLaterTurns ? ' · This page has newer turns' : '';
  return `${version} requested ${when}${later}`;
}
