import { SecondOpinionBody, SecondOpinionPatch } from '@10db/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { mintId } from '@10db/contracts';
import { baseHandlers, daemonUrl, renderWithDaemon, server } from '../../../test/daemon';
import { SecondOpinionDialog } from './second-opinion-dialog';

const DRAFT = SecondOpinionBody.parse({
  id: mintId('SecondOpinion'),
  state: 'draft',
  lens: 'question',
  question: null,
  brief: '',
  briefEdited: false,
  builderEdited: false,
  include: [],
  accountId: null,
  model: null,
  effort: null,
  weigh: false,
  verdict: null,
  findings: [],
  reply: null,
  error: null,
  omitted: [],
  landed: [],
  startedAt: null,
  finishedAt: null,
});

/** The dialog as the chat tab holds it: closing unmounts it. */
function Host() {
  const [open, setOpen] = useState(true);
  return open ? (
    <SecondOpinionDialog
      opinion={DRAFT}
      projectId={mintId('Project')}
      agent="Claude"
      has={{ plan: false, diff: false }}
      onClose={() => {
        setOpen(false);
      }}
    />
  ) : null;
}

describe('closing the Second Opinion dialog', () => {
  it('saves the brief and question still being typed', async () => {
    const saved: SecondOpinionPatch[] = [];
    server.use(
      http.patch(daemonUrl(`/second-opinions/${DRAFT.id}`), async ({ request }) => {
        saved.push(SecondOpinionPatch.parse(await request.json()));
        return HttpResponse.json(DRAFT);
      }),
      ...baseHandlers(),
    );
    renderWithDaemon(<Host />);
    fireEvent.change(await screen.findByRole('textbox', { name: 'Brief' }), {
      target: { value: 'Check the retry path' },
    });
    const question = screen.getByRole('textbox', { name: 'Question' });
    fireEvent.change(question, { target: { value: 'Can it run twice?' } });
    fireEvent.keyDown(question, { key: 'Escape' });

    await waitFor(() => {
      expect(saved).toEqual([{ brief: 'Check the retry path', question: 'Can it run twice?' }]);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
