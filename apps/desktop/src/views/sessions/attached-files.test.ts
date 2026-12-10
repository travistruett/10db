import { describe, expect, it } from 'vitest';
import { heldFiles } from './attached-files';

const notes = new File([''], 'notes.md');

describe('sendWith', () => {
  it('leaves a message sent before the first is answered without the files the first carries', async () => {
    heldFiles.change('twice', () => [notes]);
    const carried: (readonly File[])[] = [];
    const answer = Promise.withResolvers<null>();
    const deliver = (files: readonly File[]) => {
      carried.push(files);
      return answer.promise;
    };

    const first = heldFiles.sendWith('twice', deliver);
    const second = heldFiles.sendWith('twice', deliver);
    answer.resolve(null);
    await Promise.all([first, second]);

    expect(carried).toEqual([[notes], []]);
  });

  it('keeps the files waiting when the send fails, ahead of one added during it', async () => {
    const added = new File([''], 'more.md');
    heldFiles.change('failed', () => [notes]);
    const answer = Promise.withResolvers<null>();

    const send = heldFiles.sendWith('failed', () => answer.promise);
    heldFiles.change('failed', (now) => [...now, added]);
    answer.reject(new Error('offline'));

    await expect(send).rejects.toThrow('offline');
    expect(heldFiles.get('failed')).toEqual([notes, added]);
  });
});
