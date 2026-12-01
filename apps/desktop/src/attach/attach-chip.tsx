import { ActionIcon, Box, Card, Group, Image, Progress, Text, Tooltip } from '@mantine/core';
import {
  IconExternalLink,
  IconFile,
  IconFileText,
  IconFileTypePdf,
  IconFolder,
  IconPhoto,
  IconX,
} from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';
import { sizeText } from './size-text';

// One file as every surface shows it: a thumbnail or an icon for its kind, its name and size, how far it
// is while it copies, and Open and Remove where the surface offers them.

/** What a chip's icon says the file is. */
export const AttachKind = {
  Picture: 'picture',
  Pdf: 'pdf',
  Text: 'text',
  Folder: 'folder',
  Other: 'other',
} as const;
export type AttachKind = (typeof AttachKind)[keyof typeof AttachKind];

const ICON = {
  [AttachKind.Picture]: IconPhoto,
  [AttachKind.Pdf]: IconFileTypePdf,
  [AttachKind.Text]: IconFileText,
  [AttachKind.Folder]: IconFolder,
  [AttachKind.Other]: IconFile,
} as const;

/** The kind a media type or, failing that, a name's extension says. */
export function attachKind(mediaType: string, name: string): AttachKind {
  if (mediaType.startsWith('image/') || /\.(?:png|jpe?g|webp|gif)$/i.test(name))
    return AttachKind.Picture;
  if (mediaType === 'application/pdf' || /\.pdf$/i.test(name)) return AttachKind.Pdf;
  if (mediaType.startsWith('text/') || /\.(?:md|markdown|txt|csv|json|html?)$/i.test(name))
    return AttachKind.Text;
  return AttachKind.Other;
}

/**
 * A picture file as a data address for its thumbnail, since the window's policy lets an image load from
 * `data:` and not from `blob:`; null for any other file, and until it is read.
 */
export function useFileThumbnail(file: File | null): string | null {
  const [read, setRead] = useState<{ readonly file: File; readonly src: string } | null>(null);
  useEffect(() => {
    if (file?.type.startsWith('image/') !== true) return undefined;
    let current = true;
    const reader = new FileReader();
    reader.onload = () => {
      if (current && typeof reader.result === 'string') setRead({ file, src: reader.result });
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      // A file this window's reader refuses keeps its icon; it is still sent as it is.
    }
    return () => {
      current = false;
    };
  }, [file]);
  return read !== null && read.file === file ? read.src : null;
}

const THUMB = 32;

export interface AttachChipProps {
  readonly name: string;
  readonly kind: AttachKind;
  /** Left out for what has no size of its own (a linked folder). */
  readonly size?: number;
  /** The picture's address; without one the kind's icon shows. */
  readonly thumbnail?: string | null;
  /** How much has been copied, 0 to 1, while it is on its way; null once it is there. */
  readonly progress?: number | null;
  /** A line under the name in place of the size (where a linked file lives, or that it is gone). */
  readonly note?: string;
  /** The note is a problem: the chip takes a red border. */
  readonly problem?: boolean;
  readonly onOpen?: () => void;
  readonly onRemove?: () => void;
  /** Drawn as a list item, for a surface that lists its chips. */
  readonly listItem?: boolean;
}

export function AttachChip({
  name,
  kind,
  size,
  thumbnail = null,
  progress = null,
  note,
  problem = false,
  onOpen,
  onRemove,
  listItem = false,
}: AttachChipProps) {
  const Icon = ICON[kind];
  const under = note ?? (size === undefined ? null : sizeText(size));
  return (
    <Card
      {...(listItem ? { component: 'li' as const } : {})}
      withBorder
      padding={6}
      radius="md"
      maw={260}
      data-attach-chip
      style={{
        listStyle: 'none',
        ...(problem ? { borderColor: 'var(--mantine-color-red-filled)' } : {}),
      }}
    >
      <Group gap="xs" wrap="nowrap">
        {thumbnail === null ? (
          <Center32>
            <Icon size={18} stroke={1.5} />
          </Center32>
        ) : (
          <Image src={thumbnail} alt="" w={THUMB} h={THUMB} radius="sm" fit="cover" flex="none" />
        )}
        <Box miw={0} style={{ flex: 1 }}>
          <Tooltip label={name} openDelay={400} withArrow>
            <Text size="xs" fw={500} truncate>
              {name}
            </Text>
          </Tooltip>
          {progress === null ? (
            under === null ? null : (
              <Text size="xs" c={problem ? 'red' : 'dimmed'} truncate>
                {under}
              </Text>
            )
          ) : (
            <Progress
              size="xs"
              mt={6}
              value={Math.round(progress * 100)}
              aria-label={`Copying ${name}`}
            />
          )}
        </Box>
        {onOpen === undefined ? null : (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={`Open ${name}`}
            onClick={onOpen}
          >
            <IconExternalLink size={14} stroke={1.5} />
          </ActionIcon>
        )}
        {onRemove === undefined ? null : (
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
          >
            <IconX size={14} stroke={1.5} />
          </ActionIcon>
        )}
      </Group>
    </Card>
  );
}

function Center32({ children }: { readonly children: ReactNode }) {
  return (
    <Box
      w={THUMB}
      h={THUMB}
      c="dimmed"
      bg="var(--mantine-color-default-hover)"
      style={{
        flex: 'none',
        display: 'grid',
        placeItems: 'center',
        borderRadius: 'var(--mantine-radius-sm)',
      }}
    >
      {children}
    </Box>
  );
}

/** A file not yet sent, as its chip: a picture shows itself. */
export function FileChip({
  file,
  progress,
  onRemove,
  listItem,
}: {
  readonly file: File;
  readonly progress?: number | null;
  readonly onRemove?: () => void;
  readonly listItem?: boolean;
}) {
  const thumbnail = useFileThumbnail(file);
  return (
    <AttachChip
      name={file.name}
      kind={attachKind(file.type, file.name)}
      size={file.size}
      thumbnail={thumbnail}
      {...(progress === undefined ? {} : { progress })}
      {...(onRemove === undefined ? {} : { onRemove })}
      {...(listItem === undefined ? {} : { listItem })}
    />
  );
}
