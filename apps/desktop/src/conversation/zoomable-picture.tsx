import { Modal, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { CSSProperties } from 'react';
import classes from './picture-frame.module.css';

/** The frame every picture of the builder's app sits in: a hairline border, rounded, no resting shadow. */
export const pictureFrameClass = classes['frame'];

export interface ZoomablePictureProps {
  /** The picture, a data URL read with the UI token. */
  readonly src: string;
  /** Names the picture, its Enlarge control and the dialog that shows it. */
  readonly alt: string;
  /** How the picture is drawn in the thread: a thumbnail or a fixed width. The frame is the button's. */
  readonly style: CSSProperties;
  /**
   * Told when the dialog opens and closes. A drawer or modal around the picture turns its own Esc off
   * while it is open, since Mantine closes every open layer on one Esc.
   */
  readonly onOpenChange?: (open: boolean) => void;
}

/**
 * A picture in a conversation, drawn small in the thread; a click opens it in a dialog at the size the
 * window allows, and Esc or a click outside closes it.
 */
export function ZoomablePicture({ src, alt, style, onOpenChange }: ZoomablePictureProps) {
  const [opened, { open, close }] = useDisclosure(false, {
    onOpen: () => onOpenChange?.(true),
    onClose: () => onOpenChange?.(false),
  });
  return (
    <>
      <UnstyledButton
        aria-label={`Enlarge ${alt}`}
        onClick={open}
        className={`${classes['frame'] ?? ''} ${classes['zoomable'] ?? ''}`}
      >
        <img src={src} alt={alt} title={alt} style={style} />
      </UnstyledButton>
      <Modal opened={opened} onClose={close} title={alt} size="auto" centered>
        <img
          src={src}
          alt={alt}
          style={{
            display: 'block',
            maxWidth: 'calc(100vw - 96px)',
            maxHeight: 'calc(100vh - 160px)',
            width: 'auto',
            height: 'auto',
            borderRadius: 'var(--mantine-radius-sm)',
          }}
        />
      </Modal>
    </>
  );
}
