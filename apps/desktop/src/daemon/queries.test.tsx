import { fireEvent, screen, waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { baseHandlers, daemonUrl, renderWithDaemon, server } from '../test/daemon';
import { inboxItemDto } from '../test/fixtures';
import { useAnswerInbox, useWorkstreams } from './queries';

const CARD = inboxItemDto();

function Answer() {
  const history = useWorkstreams({ active: false });
  const answer = useAnswerInbox();
  const [done, setDone] = useState(false);
  return (
    <div>
      <span>{history.isSuccess ? 'history read' : 'reading history'}</span>
      <span>{answer.isPending ? 'pending' : 'idle'}</span>
      {done ? <span>done</span> : null}
      <button
        type="button"
        onClick={() => {
          answer.mutate(
            { id: CARD.id, answer: { choice: 'Hello' } },
            {
              onSuccess: () => {
                setDone(true);
              },
            },
          );
        }}
      >
        Answer
      </button>
    </div>
  );
}

describe('useAnswerInbox', () => {
  it('settles once the daemon accepts the answer, while the lists are still being read again', async () => {
    let reads = 0;
    let rereadStarted = false;
    server.use(
      http.post(daemonUrl('/inbox/:id/answer'), () =>
        HttpResponse.json(inboxItemDto({ ...CARD, state: 'RESOLVED' })),
      ),
      http.get(daemonUrl('/workstreams'), async () => {
        reads += 1;
        if (reads > 1) {
          rereadStarted = true;
          await delay('infinite');
        }
        return HttpResponse.json([]);
      }),
      ...baseHandlers(),
    );
    renderWithDaemon(<Answer />);
    await screen.findByText('history read');

    fireEvent.click(screen.getByRole('button', { name: 'Answer' }));

    await screen.findByText('done');
    expect(screen.getByText('idle').textContent).toBe('idle');
    await waitFor(() => {
      expect(rereadStarted).toBe(true);
    });
  });
});
