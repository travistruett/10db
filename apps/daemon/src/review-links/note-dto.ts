import { ReviewNoteDto, TaskScreenId } from '@10db/contracts';
import type { ReviewNoteRow } from '@10db/db';

/**
 * A stored note as the builder's clients read it. The pick keeps its tag and text only: its selector, box and
 * viewport stay on the Mac.
 */
export function toReviewNoteDto(row: ReviewNoteRow): ReviewNoteDto {
  return ReviewNoteDto.parse({
    id: row.id,
    linkId: row.linkId,
    route: row.route,
    pick: row.pick === null ? null : { tag: row.pick.tag, text: row.pick.text },
    text: row.text,
    generation: row.generation,
    receivedAt: row.receivedAt,
    late: row.late,
    closed: row.closedAt !== null,
    crop: row.cropState,
    cropScreenId: row.cropId === null ? null : TaskScreenId.parse(row.cropId),
  });
}
