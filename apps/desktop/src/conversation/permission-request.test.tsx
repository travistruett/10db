import { fireEvent, screen, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { baseHandlers, daemonUrl, renderWithDaemon, server } from '../test/daemon';
import { inboxItemDto } from '../test/fixtures';
import { PermissionRequest } from './permission-request';

describe('a question card docked in a conversation', () => {
  it('sends one answer for ⌘↩ typed in its note', async () => {
    const item = inboxItemDto({ recommendation: 'Hello' });
    const sent: unknown[] = [];
    server.use(
      http.post(daemonUrl(`/inbox/${item.id}/answer`), async ({ request }) => {
        sent.push(await request.json());
        await delay(50);
        return HttpResponse.json({ ...item, state: 'RESOLVED' });
      }),
      ...baseHandlers(),
    );
    renderWithDaemon(<PermissionRequest items={[item]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a Note' }));
    const note = screen.getByRole('textbox', { name: 'Note' });
    fireEvent.change(note, { target: { value: 'Say it warmly' } });
    fireEvent.keyDown(note, { key: 'Enter', metaKey: true });

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Note' })).toBeNull();
    });
    expect(sent).toHaveLength(1);
  });
});
