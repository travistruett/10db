import type { ProjectId } from '@10db/contracts';
import { Badge, Box, CloseButton, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { useEffect, useState, type RefObject } from 'react';
import type { DraftPick, DraftReviewNote } from '../../conversation/drafts';
import { dropPreviewPicks, flashPreviewPick } from '../../desktop/preview';
import { pickSource, pickTitle } from './pick-message';

// Pick on Page spec §4: a page's picks waiting in its composer, above the input. A chip shows the crop,
// the number its badge has in the Preview, the element, its component and file, and the note; a click
// flashes the badge, and × drops the pick from the draft and the page. A reviewer's notes wait beside them.

function Crop({ file }: { readonly file: File | null }) {
  // A data address, since the window's policy lets an image load from `data:` and not from `blob:`.
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (file === null) return;
    let current = true;
    const reader = new FileReader();
    reader.onload = () => {
      if (current && typeof reader.result === 'string') setSrc(reader.result);
    };
    reader.readAsDataURL(file);
    return () => {
      current = false;
    };
  }, [file]);
  const look = {
    borderRadius: 'var(--mantine-radius-sm)',
    display: 'block',
    flex: 'none',
  } as const;
  return src === null ? (
    <Box w={56} h={40} bg="var(--mantine-color-default-hover)" style={look} />
  ) : (
    <img
      src={src}
      alt=""
      width={56}
      height={40}
      style={{ objectFit: 'cover', objectPosition: 'top left', ...look }}
    />
  );
}

export interface PickChipsProps {
  readonly projectId: ProjectId;
  readonly route: string | null;
  readonly picks: readonly DraftPick[];
  readonly onRemove: (pickId: string) => void;
  /** Where the cursor goes when the Preview brings the window forward. */
  readonly headRef: RefObject<HTMLDivElement | null>;
}

export function PickChips({ projectId, route, picks, onRemove, headRef }: PickChipsProps) {
  if (picks.length === 0) return null;
  return (
    <Stack gap={6} pb={6} component="section" aria-label="Picks from the page">
      <Group gap={6} ref={headRef} tabIndex={-1} style={{ outline: 'none' }}>
        <Box w={6} h={6} bg="var(--mantine-color-pink-filled)" style={{ borderRadius: '50%' }} />
        <Text size="xs" c="dimmed">
          {picks.length} pick{picks.length === 1 ? '' : 's'} from {route ?? 'the page'}
        </Text>
      </Group>
      <Stack gap={6} component="ul" m={0} p={0}>
        {picks.map(({ pick, crop }, index) => {
          const source = pickSource(pick);
          return (
            <Group
              key={pick.id}
              component="li"
              wrap="nowrap"
              align="flex-start"
              gap="sm"
              p="xs"
              bg="var(--mantine-color-body)"
              style={{ listStyle: 'none', borderRadius: 'var(--mantine-radius-sm)' }}
            >
              <UnstyledButton
                aria-label={`Show pick ${String(index + 1)} on the page`}
                onClick={() => {
                  void flashPreviewPick(projectId, pick.id);
                }}
                style={{ display: 'flex', gap: 'var(--mantine-spacing-sm)', flex: 1, minWidth: 0 }}
              >
                <Crop file={crop} />
                <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                  <Group gap={6} wrap="nowrap">
                    <Badge size="xs" circle color="pink" variant="filled">
                      {index + 1}
                    </Badge>
                    <Text size="xs" truncate>
                      {pickTitle(pick)}
                    </Text>
                  </Group>
                  {source.component === '' && source.file === '' ? null : (
                    <Text size="xs" ff="monospace" truncate>
                      <Text span inherit c="cyan">
                        {source.component}
                      </Text>{' '}
                      <Text span inherit c="dimmed">
                        {source.file}
                      </Text>
                    </Text>
                  )}
                  {pick.note === '' ? (
                    <Text size="xs" c="dimmed" fs="italic">
                      no note
                    </Text>
                  ) : (
                    <Text size="xs" lineClamp={2}>
                      {pick.note}
                    </Text>
                  )}
                </Stack>
              </UnstyledButton>
              <CloseButton
                size="sm"
                aria-label={`Remove pick ${String(index + 1)}`}
                onClick={() => {
                  onRemove(pick.id);
                  void dropPreviewPicks(projectId, [pick.id]);
                }}
              />
            </Group>
          );
        })}
      </Stack>
    </Stack>
  );
}

export interface ReviewNoteChipsProps {
  readonly notes: readonly DraftReviewNote[];
  readonly onRemove: (noteId: DraftReviewNote['note']['id']) => void;
  /** Where the cursor goes when the Inbox's Open in Workbench brings the page forward. */
  readonly headRef?: RefObject<HTMLDivElement | null> | undefined;
}

/** What a note points at, in the reviewer's own element text: plain text, never markup. */
function noteTitle(entry: DraftReviewNote): string {
  const pick = entry.note.pick;
  if (pick === null) return 'The whole page';
  const what = pick.area === true ? 'Area' : pick.tag;
  return pick.text === '' ? what : `${what} “${pick.text}”`;
}

/**
 * A reviewer's notes waiting in a page's composer, one group a link: "2 notes from Mark, on /settings",
 * then a chip a note with its words and 10db's crop of its element. × drops the note from the draft only;
 * its card keeps it open. Words are the reviewer's, drawn as text.
 */
export function ReviewNoteChips({ notes, onRemove, headRef }: ReviewNoteChipsProps) {
  const groups = new Map<string, DraftReviewNote[]>();
  for (const entry of notes) {
    groups.set(entry.note.linkId, [...(groups.get(entry.note.linkId) ?? []), entry]);
  }
  if (groups.size === 0) return null;
  let first = true;
  return (
    <>
      {[...groups.entries()].map(([linkId, group]) => {
        const head = group[0];
        const commonRoute = group.every(
          ({ note }) => !note.openingRouteOnly && note.route === head?.note.route,
        )
          ? head?.note.route
          : undefined;
        const ref = first ? headRef : undefined;
        first = false;
        return (
          <Stack key={linkId} gap={6} pb={6} component="section" aria-label="Notes from a reviewer">
            <Group gap={6} ref={ref} tabIndex={-1} style={{ outline: 'none' }}>
              <Box
                w={6}
                h={6}
                bg="var(--mantine-color-grape-filled)"
                style={{ borderRadius: '50%' }}
              />
              <Text size="xs" c="dimmed">
                {group.length} note{group.length === 1 ? '' : 's'} from {head?.reviewer ?? ''}
                {commonRoute ? `, on ${commonRoute}` : ''}
              </Text>
            </Group>
            <Stack gap={6} component="ul" m={0} p={0}>
              {group.map((entry, index) => (
                <Group
                  key={entry.note.id}
                  component="li"
                  wrap="nowrap"
                  align="flex-start"
                  gap="sm"
                  p="xs"
                  bg="var(--mantine-color-body)"
                  style={{ listStyle: 'none', borderRadius: 'var(--mantine-radius-sm)' }}
                >
                  <Crop file={entry.crop} />
                  <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                    <Group gap={6} wrap="nowrap">
                      <Badge size="xs" circle color="grape" variant="light">
                        {index + 1}
                      </Badge>
                      <Text size="xs" fw={500} truncate>
                        {noteTitle(entry)}
                      </Text>
                    </Group>
                    {commonRoute ? null : (
                      <Text size="xs" c="dimmed" truncate>
                        {entry.note.openingRouteOnly ? 'Link opened on ' : ''}
                        {entry.note.route}
                      </Text>
                    )}
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {entry.note.text}
                    </Text>
                  </Stack>
                  <CloseButton
                    size="sm"
                    aria-label={`Drop note ${String(index + 1)}`}
                    onClick={() => {
                      onRemove(entry.note.id);
                    }}
                  />
                </Group>
              ))}
            </Stack>
          </Stack>
        );
      })}
    </>
  );
}
