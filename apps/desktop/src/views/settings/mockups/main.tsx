import '@mantine/core/styles.css';
import '../../../light-surfaces.css';
import '../../../plain-links.css';
import { Box, MantineProvider } from '@mantine/core';
import { createRoot } from 'react-dom/client';
import { cssVariablesResolver, theme } from '../../../theme';
import { FeedbackCardMockup } from './feedback-card-mockup';
import { GuestPreviewMockup } from './guest-preview-mockup';
import { ReviewLinksMockup } from './review-links-mockup';
import { ShareDialogMockup } from './share-dialog-mockup';

// Throwaway static pages for the builder to react to: the surface is chosen by the address's #hash.
const SURFACES = {
  share: ShareDialogMockup,
  links: ReviewLinksMockup,
  guest: GuestPreviewMockup,
  feedback: FeedbackCardMockup,
};

function surfaceOf(hash: string) {
  const name = hash.replace('#', '');
  return name === 'links' || name === 'guest' || name === 'feedback'
    ? SURFACES[name]
    : SURFACES.share;
}

const Page = surfaceOf(window.location.hash);
window.addEventListener('hashchange', () => {
  window.location.reload();
});
const root = document.getElementById('root');
if (root === null) throw new Error('No root element');

createRoot(root).render(
  <MantineProvider
    theme={theme}
    cssVariablesResolver={cssVariablesResolver}
    defaultColorScheme="dark"
  >
    <Box p="xl" maw={1100} mx="auto">
      <Page />
    </Box>
  </MantineProvider>,
);
