import { screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { NewProjectModal } from '../../shell/new-project-modal';
import { baseHandlers, renderWithDaemon, server } from '../../test/daemon';

it("puts the New Project modal's focus in the typed folder path, not on its close button", async () => {
  server.use(...baseHandlers());
  renderWithDaemon(<NewProjectModal onClose={() => undefined} onCreated={() => undefined} />);
  const path = await screen.findByRole('textbox', { name: 'Folder path' });
  // The modal's focus trap moves focus from a timer after it opens; a path typed before that must not lose it.
  await waitFor(() => {
    expect(document.activeElement).toBe(path);
  });
});
