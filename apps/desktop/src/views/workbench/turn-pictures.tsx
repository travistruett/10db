import type { TaskScreenDto } from '@10db/contracts';
import { Group, Skeleton, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { ZoomablePicture } from '../../conversation';
import { useScreenPicture } from '../../daemon/screen-queries';
import { screenAlt } from './screen-alt';

// Workbench spec §4.2, §4.3, §10: pictures of the builder's app in a page's thread: the goal's earlier
// pictures of the page and the before at the top, and each turn's under its reply. They stay on the Mac; the UI reads them by id with its token.

/** One picture, read with the UI token, which a click enlarges; its alt text says the page, when, and the window. */
export function ScreenPicture({
  screen,
  name,
  width = 320,
  fromGoal = false,
  onOpenChange,
}: {
  readonly screen: TaskScreenDto;
  readonly name: string;
  readonly width?: number;
  /** Taken for another task of the goal this page's task is in. */
  readonly fromGoal?: boolean;
  /** Told when the enlarged picture opens and closes. */
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const image = useScreenPicture(screen.id);
  const alt = screenAlt(name, screen, fromGoal);
  if (image.isError)
    return (
      <Text size="xs" c="dimmed">
        {alt} can no longer be shown.
      </Text>
    );
  if (image.data === undefined)
    return (
      // The picture's own shape, so nothing moves when it lands.
      <Skeleton
        role="img"
        aria-label={`Loading ${alt}`}
        w={width}
        maw="100%"
        radius="sm"
        style={{
          aspectRatio: `${String(screen.width)} / ${String(screen.height)}`,
          border: '1px solid var(--mantine-color-default-border)',
        }}
      />
    );
  return (
    <ZoomablePicture
      src={image.data}
      alt={alt}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      style={{
        display: 'block',
        width,
        maxWidth: '100%',
        height: 'auto',
        border: '1px solid var(--mantine-color-default-border)',
        borderRadius: 'var(--mantine-radius-sm)',
      }}
    />
  );
}

/** A row of pictures; nothing when there are none. */
export function TurnPictures({
  screens,
  name,
}: {
  readonly screens: readonly TaskScreenDto[];
  readonly name: string;
}) {
  if (screens.length === 0) return null;
  return (
    <Group gap="xs" align="flex-start" wrap="wrap" mt={4}>
      {screens.map((screen) => (
        <ScreenPicture key={screen.id} screen={screen} name={name} />
      ))}
    </Group>
  );
}

/**
 * The pictures a goal's earlier tasks kept of this page, then the page's own before (spec §4.2, P8):
 * nothing when there are neither.
 */
export function OpeningPictures({
  fromGoal,
  befores,
  name,
  beforePending = false,
}: {
  readonly fromGoal: readonly TaskScreenDto[];
  readonly befores: readonly TaskScreenDto[];
  readonly name: string;
  /** A before is being taken: its place is held, so it never appears out of nowhere. */
  readonly beforePending?: boolean;
}) {
  // A before this page waited for that ended with no picture says so, rather than leaving a gap.
  const [waited, setWaited] = useState(beforePending);
  if (beforePending && !waited) setWaited(true);
  if (befores.length === 0 && beforePending)
    return (
      <Stack gap={4}>
        <Skeleton
          role="img"
          aria-label={`Taking a before picture of ${name}`}
          w={320}
          maw="100%"
          radius="sm"
          style={{
            aspectRatio: '16 / 10',
            border: '1px solid var(--mantine-color-default-border)',
          }}
        />
        <Text size="xs" c="dimmed">
          Taking a before picture…
        </Text>
      </Stack>
    );
  if (waited && befores.length === 0 && fromGoal.length === 0)
    return (
      <Text size="xs" c="dimmed">
        No before picture could be taken of this page.
      </Text>
    );
  // Named under the picture, where the placeholder's words were, so it reads as the page untouched.
  if (fromGoal.length === 0)
    return befores.length === 0 ? null : (
      <Stack gap={4}>
        <TurnPictures screens={befores} name={name} />
        <Text size="xs" c="dimmed">
          Before any changes
        </Text>
      </Stack>
    );
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        Earlier in This Goal
      </Text>
      <Group gap="xs" align="flex-start" wrap="wrap">
        {fromGoal.map((screen) => (
          <ScreenPicture key={screen.id} screen={screen} name={name} fromGoal />
        ))}
        {befores.map((screen) => (
          <ScreenPicture key={screen.id} screen={screen} name={name} />
        ))}
      </Group>
    </Stack>
  );
}
