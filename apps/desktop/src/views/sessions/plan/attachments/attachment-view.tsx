import {
  mockupDocument,
  type ShapeAttachment,
  type ShapeAttachmentId,
  type ShapeId,
} from '@10db/contracts';
import { Box, Modal, Skeleton, Text, UnstyledButton, useComputedColorScheme } from '@mantine/core';
import { useDisclosure, useElementSize } from '@mantine/hooks';
import { IconArrowsMaximize } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { useMockupImage } from '../../../../daemon/shape-queries';
import classes from './attachment-view.module.css';
import { chartRefusal, chartSvg, mermaidSvg, svgDataUrl } from './safe-render';

// Shape spec §10.3: one attachment, rendered inert. See safe-render.ts for what makes each safe.

type Drawn =
  | { readonly state: 'drawing' }
  | { readonly state: 'drawn'; readonly src: string }
  | { readonly state: 'failed'; readonly why: string };

/** Draws `draw` once per `key`, and forgets a drawing that finishes after the inputs changed. */
function useDrawing(key: string, draw: () => Promise<string>): Drawn {
  const [drawn, setDrawn] = useState<{ readonly key: string; readonly value: Drawn }>({
    key,
    value: { state: 'drawing' },
  });
  useEffect(() => {
    let live = true;
    draw().then(
      (svg) => {
        if (live) setDrawn({ key, value: { state: 'drawn', src: svgDataUrl(svg) } });
      },
      (error: unknown) => {
        if (live)
          setDrawn({
            key,
            value: { state: 'failed', why: error instanceof Error ? error.message : String(error) },
          });
      },
    );
    return () => {
      live = false;
    };
    // `draw` is rebuilt each render; `key` names what it draws.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return drawn.key === key ? drawn.value : { state: 'drawing' };
}

function Drawing({ drawn, label }: { readonly drawn: Drawn; readonly label: string }) {
  if (drawn.state === 'drawing') return <Skeleton height={120} aria-hidden="true" />;
  if (drawn.state === 'failed')
    return (
      <Text size="xs" c="dimmed">
        {`${label} couldn’t be drawn: ${drawn.why}`}
      </Text>
    );
  return <img src={drawn.src} alt={label} style={{ maxWidth: '100%', display: 'block' }} />;
}

function MermaidView({ source, title }: { readonly source: string; readonly title: string }) {
  const dark = useComputedColorScheme('dark') === 'dark';
  const drawn = useDrawing(`${dark ? 'dark' : 'light'}\0${source}`, () => mermaidSvg(source, dark));
  return <Drawing drawn={drawn} label={`Diagram: ${title}`} />;
}

function ChartView({
  spec,
  title,
}: {
  readonly spec: Readonly<Record<string, unknown>>;
  readonly title: string;
}) {
  const refusal = chartRefusal(spec);
  const drawn = useDrawing(JSON.stringify(spec), () =>
    refusal === null ? chartSvg(spec) : Promise.reject(new Error(refusal)),
  );
  if (refusal !== null)
    return (
      <Text size="xs" c="dimmed">
        {refusal}
      </Text>
    );
  return <Drawing drawn={drawn} label={`Chart: ${title}`} />;
}

function Frame({
  html,
  title,
  height,
}: {
  readonly html: string;
  readonly title: string;
  readonly height: number | string;
}) {
  return (
    <Box
      component="iframe"
      // An empty sandbox: no allow-scripts, no allow-same-origin, no forms, popups or navigation.
      sandbox=""
      srcDoc={mockupDocument(html)}
      title={`Mockup: ${title}`}
      referrerPolicy="no-referrer"
      loading="lazy"
      w="100%"
      h={height}
      style={{ border: 0, display: 'block', background: 'white' }}
    />
  );
}

/** The width a mock-up is drawn at before its thumbnail scales it down to the row. */
const MOCKUP_WIDTH = 960;
/** The thumbnail's height in the row. */
const THUMB_HEIGHT = 160;

/** What draws a mock-up: HTML, or a picture of the plan (read through its attachment). */
export type MockupSource =
  | { readonly kind: 'html'; readonly html: string }
  | { readonly kind: 'image'; readonly shapeId: ShapeId; readonly attachmentId: ShapeAttachmentId };

/** A mock-up picture, as it is stored: scaled to its box, or its own size when `fit` is "natural". */
function MockupImage({
  shapeId,
  attachmentId,
  title,
  fit,
}: {
  readonly shapeId: ShapeId;
  readonly attachmentId: ShapeAttachmentId;
  readonly title: string;
  readonly fit: 'cover' | 'natural';
}) {
  const image = useMockupImage(shapeId, attachmentId);
  if (image.isError)
    return (
      <Text size="xs" c="dimmed">
        {`The mock-up picture couldn’t be loaded: ${image.error.message}`}
      </Text>
    );
  if (image.data === undefined) return <Skeleton height={THUMB_HEIGHT} aria-hidden="true" />;
  return fit === 'cover' ? (
    <img
      src={image.data}
      alt={`Mockup: ${title}`}
      style={{
        width: '100%',
        height: THUMB_HEIGHT,
        objectFit: 'cover',
        objectPosition: 'top',
        display: 'block',
      }}
    />
  ) : (
    <img src={image.data} alt={`Mockup: ${title}`} style={{ maxWidth: '100%', display: 'block' }} />
  );
}

/**
 * A mock-up at full size, for a modal: its page in a frame, or its picture at its own size, scrolling.
 */
export function MockupFull({
  source,
  title,
}: {
  readonly source: MockupSource;
  readonly title: string;
}) {
  if (source.kind === 'html') return <Frame html={source.html} title={title} height="70vh" />;
  return (
    <Box mah="70vh" style={{ overflow: 'auto' }}>
      <MockupImage
        shapeId={source.shapeId}
        attachmentId={source.attachmentId}
        title={title}
        fit="natural"
      />
    </Box>
  );
}

/**
 * The picture of a mock-up as a thumbnail: an HTML page drawn at a desktop width and scaled down to its
 * box, or a dropped picture cropped at its top, fading at its foot, with an expand mark in its corner.
 * It takes no clicks: the button or card around it opens the mock-up.
 */
export function MockupThumb({
  source,
  title,
}: {
  readonly source: MockupSource;
  readonly title: string;
}) {
  const { ref, width } = useElementSize();
  const scale = width === 0 ? 1 : width / MOCKUP_WIDTH;
  return (
    <div ref={ref} className={classes['thumb']} style={{ height: THUMB_HEIGHT }}>
      {source.kind === 'html' ? (
        <Box
          w={MOCKUP_WIDTH}
          h={THUMB_HEIGHT / scale}
          style={{
            transform: `scale(${String(scale)})`,
            transformOrigin: 'top left',
            pointerEvents: 'none',
          }}
        >
          <Frame html={source.html} title={title} height="100%" />
        </Box>
      ) : (
        <MockupImage
          shapeId={source.shapeId}
          attachmentId={source.attachmentId}
          title={title}
          fit="cover"
        />
      )}
      <span className={classes['fade']} aria-hidden="true" />
      <span className={classes['expand']} aria-hidden="true">
        <IconArrowsMaximize size={14} stroke={1.75} />
      </span>
    </div>
  );
}

/** A mock-up's thumbnail in a row; a click opens it full size in a modal. */
export function MockupFrame({
  source,
  title,
}: {
  readonly source: MockupSource;
  readonly title: string;
}) {
  const [full, { open, close }] = useDisclosure(false);
  return (
    <>
      <UnstyledButton
        aria-label={`Open mock-up full size: ${title}`}
        onClick={open}
        className={classes['open']}
      >
        <MockupThumb source={source} title={title} />
      </UnstyledButton>
      <Modal opened={full} onClose={close} title={`Mock-up: ${title}`} size="xl">
        <MockupFull source={source} title={title} />
      </Modal>
    </>
  );
}

export function AttachmentView({
  attachment,
  title,
  of,
}: {
  readonly attachment: ShapeAttachment;
  readonly title: string;
  /** The plan and attachment a picture is read through; a picture with none cannot be drawn. */
  readonly of?: { readonly shapeId: ShapeId; readonly attachmentId: ShapeAttachmentId };
}) {
  switch (attachment.kind) {
    case 'mermaid':
      return <MermaidView source={attachment.source} title={title} />;
    case 'chart':
      return <ChartView spec={attachment.spec} title={title} />;
    case 'mockup':
      return <MockupFrame source={{ kind: 'html', html: attachment.html }} title={title} />;
    case 'image':
      return of === undefined ? null : (
        <MockupFrame source={{ kind: 'image', ...of }} title={title} />
      );
  }
}
