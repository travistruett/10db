import type { KnowledgeItemKind, ProjectViewDto, TaggedRecord } from '@10db/contracts';
import { useState } from 'react';
import { KnowledgeBanner } from './knowledge-banner';
import { TagsDialog } from './suggest-tags-dialog';

const lineOf = (count: number, what: string): string =>
  count === 1
    ? `1 ${what.replace(/s$/, '')} is for an area this project no longer has, so no agent gets it.`
    : `${String(count)} ${what} are for areas this project no longer has, so no agent gets them.`;

/** The line that says a list has lost records, and the dialog that gives them places. With none it draws nothing. */
export function LostRecords({
  project,
  kind,
  what,
  records,
}: {
  readonly project: ProjectViewDto;
  readonly kind: KnowledgeItemKind;
  /** "principles" or "decisions". */
  readonly what: string;
  readonly records: readonly TaggedRecord[];
}) {
  const [open, setOpen] = useState(false);
  const lost = new Set(records.filter((r) => r.lost).map((r) => r.id));
  return (
    <>
      {lost.size === 0 ? null : (
        <KnowledgeBanner
          action="Choose Places"
          onAction={() => {
            setOpen(true);
          }}
        >
          {lineOf(lost.size, what)}
        </KnowledgeBanner>
      )}
      {open ? (
        <TagsDialog
          project={project}
          ask={{ lost: kind }}
          what={what}
          waiting={lost}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
