import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithTheme } from '../test/theme';
import { Composer, type ComposerUploads } from './composer';
import { applyDraftChange, EMPTY_DRAFT, type Draft } from './drafts';

function Drafted({
  onSend,
  uploads,
}: {
  readonly onSend: (draft: Draft) => void;
  readonly uploads?: ComposerUploads;
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  return (
    <Composer
      draft={draft}
      onDraft={(change) => {
        setDraft((now) => applyDraftChange(now, change));
      }}
      capabilities={{ images: ['png'] }}
      phase={{ stop: null, send: 'filled', placeholder: 'Message', hint: null }}
      disabledReason={null}
      onSend={onSend}
      onStop={() => undefined}
      {...(uploads === undefined ? {} : { uploads })}
    />
  );
}

/** Drops `file` on `target`; the files reach the composer a few ticks later, as in a browser. */
function drop(target: Element, file: File): void {
  fireEvent.drop(target, {
    dataTransfer: {
      types: ['Files'],
      files: [file],
      items: [{ kind: 'file', type: file.type, getAsFile: () => file }],
    },
  });
}

function typeInto(input: Element, value: string): void {
  fireEvent.change(input, { target: { value } });
}

describe('a file dropped into the composer', () => {
  it('keeps the words typed before it arrived, and Enter sends both', async () => {
    const onSend = vi.fn();
    renderWithTheme(<Drafted onSend={onSend} />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });

    drop(input, new File(['png'], 'shot.png', { type: 'image/png' }));
    typeInto(input, 'Thin out the scrollbars');

    await screen.findByRole('list', { name: 'Pictures to send' });
    expect(input.value).toBe('Thin out the scrollbars');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Thin out the scrollbars',
        pictures: [expect.objectContaining({ name: 'shot.png' })],
      }),
    );
  });

  it('that uploads at once is there before the message sent after it', async () => {
    const onSend = vi.fn();
    let uploaded = (): void => undefined;
    const upload = new Promise<void>((resolve) => {
      uploaded = resolve;
    });
    const onFiles = vi.fn(() => upload);
    renderWithTheme(
      <Drafted onSend={onSend} uploads={{ onFiles, refused: [], onDismiss: vi.fn() }} />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });

    drop(input, new File(['# Notes'], 'notes.md', { type: 'text/markdown' }));
    await waitFor(() => {
      expect(onFiles).toHaveBeenCalled();
    });
    typeInto(input, 'Thin out the scrollbars');
    fireEvent.keyDown(input, { key: 'Enter' });
    // The words leave the input as Enter is pressed, and wait for the file.
    expect(input.value).toBe('');
    expect(onSend).not.toHaveBeenCalled();

    uploaded();
    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Thin out the scrollbars' }),
      );
    });
  });
});
