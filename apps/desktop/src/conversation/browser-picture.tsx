import type { ConversationFileId, ConversationId } from '@10db/contracts';
import { Box, Text } from '@mantine/core';
import { useConversationPicture } from '../daemon/conversation-queries';
import { useRenderMode } from '../screens/render-context';
import { ZoomablePicture } from './zoomable-picture';

/** A full-page picture can be many screens tall; the thread draws it at most this tall. */
const PICTURE_MAX_HEIGHT = 360;

export interface BrowserPictureProps {
  readonly conversationId: ConversationId;
  readonly picture: {
    readonly fileId: ConversationFileId;
    readonly width: number;
    readonly height: number;
  };
  /** Names the picture: the line that says what it shows. */
  readonly alt: string;
}

/**
 * A picture the session's browser took, under the line that says which page it is. A screen drawn for
 * Plan shows the line alone: its render token reads no kept picture.
 */
export function BrowserPicture(props: BrowserPictureProps) {
  return useRenderMode() === null ? <KeptPicture {...props} /> : null;
}

function KeptPicture({ conversationId, picture, alt }: BrowserPictureProps) {
  const image = useConversationPicture(conversationId, picture.fileId);
  if (image.isError)
    return (
      <Text size="xs" c="dimmed">
        The picture can no longer be shown.
      </Text>
    );
  if (image.data === undefined)
    return (
      <Text size="xs" c="dimmed">
        Loading the picture…
      </Text>
    );
  return (
    <Box mt={4}>
      <ZoomablePicture
        src={image.data}
        alt={alt}
        style={{
          display: 'block',
          maxWidth: '100%',
          maxHeight: PICTURE_MAX_HEIGHT,
          width: 'auto',
          height: 'auto',
        }}
      />
    </Box>
  );
}
