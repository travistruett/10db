import type { ProjectId, UpdateDto } from '@10db/contracts';
import { Stack } from '@mantine/core';
import type { Icon } from '@tabler/icons-react';
import { useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useMarkUpdates } from '../../daemon/updates-queries';
import { CardActions } from './card-actions';
import { CardHeader } from './card-header';
import { CardSurface } from './card-surface';
import classes from './inbox-card.module.css';
import { updateTitle } from './update-rows';

/** Whether the app here has the window's pages: a phone's has the Inbox and Factory only. */
export function useHasWindowPages(): boolean {
  return '/radar' in useRouter().routesByPath;
}

/**
 * An update's content, laid out as a card's is: what it is and where it is from, its own parts, and a bar at the
 * pane's foot. The bar holds the ways out and Mark Unread, never an answer, since nothing waits on the builder.
 */
export function UpdatePage({
  update,
  icon,
  kind,
  sentence = null,
  projectId,
  start,
  secondary = [],
  children,
}: {
  readonly update: UpdateDto;
  readonly icon: Icon;
  readonly kind: string;
  readonly sentence?: string | null;
  readonly projectId: ProjectId | null;
  /** The ways out, at the bar's left. */
  readonly start: readonly ReactNode[];
  readonly secondary?: readonly { readonly label: string; readonly onClick: () => void }[];
  readonly children: ReactNode;
}) {
  const mark = useMarkUpdates();
  return (
    <CardSurface framed={false} selected>
      <Stack gap="md" className={classes['content']}>
        <CardHeader
          item={{ title: updateTitle(update), projectId, createdAt: update.at }}
          icon={icon}
          kind={kind}
          sentence={sentence === null ? null : { text: sentence, testId: 'update-why' }}
          framed={false}
          quiet
        />
        {children}
      </Stack>
      <CardActions
        framed={false}
        start={start}
        secondary={[
          ...secondary,
          {
            label: update.unread ? 'Mark Read' : 'Mark Unread',
            onClick: () => {
              mark.mutate({ updates: [update], read: update.unread });
            },
          },
        ]}
      />
    </CardSurface>
  );
}
