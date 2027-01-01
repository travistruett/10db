import { REVIEW_ENTRY_PATH, ReviewNoteDto, TaskScreenId } from '@10db/contracts';
import type { ReviewNoteRow } from '@10db/db';

/**
 * A stored note as the builder's clients read it. The pick keeps its tag, its text and whether it is a drawn
 * area: its selector, boxes and viewport stay on the Mac.
 */
export function toReviewNoteDto(row: ReviewNoteRow, openingRoute: string): ReviewNoteDto {
  const entry = row.pick === null && row.route === REVIEW_ENTRY_PATH;
  return ReviewNoteDto.parse({
    id: row.id,
    linkId: row.linkId,
    route: entry ? openingRoute : row.route,
    ...(entry ? { openingRouteOnly: true } : {}),
    pick:
      row.pick === null
        ? null
        : {
            tag: row.pick.tag,
            text: row.pick.text,
            ...(row.pick.area === undefined ? {} : { area: true }),
          },
    text: row.text,
    late: row.late,
    closed: row.closedAt !== null,
    crop: row.cropState,
    cropScreenId: row.cropId === null ? null : TaskScreenId.parse(row.cropId),
  });
}
