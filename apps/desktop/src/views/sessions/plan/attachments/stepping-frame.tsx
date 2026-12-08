import { MockupKeyMessage, MockupStepKey } from '@10db/contracts';
import { Box } from '@mantine/core';
import { useWindowEvent } from '@mantine/hooks';
import { useRef } from 'react';

/**
 * A full-size mock-up that tells the viewer about ← and → pressed inside it. `allow-scripts` alone: the
 * frame's origin is opaque, so it reaches nothing of the window, and the document's policy
 * (`mockupKeyDocument`) runs 10db's pinned script and nothing the mock-up holds.
 */
export function SteppingFrame({
  document,
  title,
  onStep,
}: {
  readonly document: string;
  readonly title: string;
  readonly onStep: (by: -1 | 1) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useWindowEvent('message', (event) => {
    if (event.source === null || event.source !== frame.current?.contentWindow) return;
    const message = MockupKeyMessage.safeParse(event.data);
    if (message.success) onStep(message.data.key === MockupStepKey.Previous ? -1 : 1);
  });
  return (
    <Box
      component="iframe"
      ref={frame}
      sandbox="allow-scripts"
      srcDoc={document}
      title={`Mockup: ${title}`}
      referrerPolicy="no-referrer"
      w="100%"
      h="70vh"
      style={{ border: 0, display: 'block', background: 'white' }}
    />
  );
}
