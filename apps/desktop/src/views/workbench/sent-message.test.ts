import { PickArrived, ReviewNoteDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT } from '../../conversation/drafts';
import { reviewNotesMessage, withArrivedPick } from './pick-message';
import { parseSentMessage } from './sent-message';

const pick = PickArrived.parse({
  projectId: 'prj_0193f1a2-7b3c-7def-8a01-23456789abcd',
  taskId: 'tsk_0193f1a2-7b3c-7def-8a01-23456789abcd',
  pick: {
    id: 'pk_1',
    kind: 'element',
    elements: [
      {
        tag: 'button',
        selector: 'main > button',
        text: 'Save',
        rect: { x: 1, y: 2, width: 3, height: 4 },
        component: null,
        source: null,
      },
    ],
    area: null,
    note: 'make it secondary\nand smaller',
    route: '/settings',
    viewport: { width: 1280, height: 800, dpr: 2 },
    engine: 'WebKit',
  },
  crop: null,
});
const note = (id: string, words: string, element: boolean) =>
  ReviewNoteDto.parse({
    id,
    linkId: 'rl_0193f1a2-7b3c-7def-8a01-23456789abcd',
    route: '/settings',
    pick: element ? { tag: 'h1', text: 'Title' } : null,
    text: words,
    generation: 1,
    receivedAt: '2026-11-29T10:00:00.000Z',
    late: false,
    closed: false,
    crop: 'none',
    cropScreenId: null,
  });

describe('a sent message of picks and notes, read back for the thread', () => {
  it('gives the words and a row each, and reads nothing it did not write', () => {
    const draft = {
      ...withArrivedPick({ ...EMPTY_DRAFT, text: 'please look' }, pick).draft,
      reviewNotes: [
        {
          note: note('abcdefghijklmnop', 'cut off\n````\nat the top', true),
          reviewer: 'Mark',
          crop: null,
        },
        { note: note('abcdefghijklmnoq', 'too wide', false), reviewer: 'Mark', crop: null },
      ],
    };
    const sent = parseSentMessage(reviewNotesMessage(draft).text);
    expect(sent?.words).toBe('please look');
    expect(sent?.rows.map((r) => [r.title, r.words, r.from])).toEqual([
      ['button “Save”', 'make it secondary\nand smaller', null],
      ['h1 "Title"', 'cut off\n````\nat the top', 'Mark'],
      ['The whole page', 'too wide', 'Mark'],
    ]);
    expect(parseSentMessage('plain words, no block')).toBeNull();
    expect(parseSentMessage(`${reviewNotesMessage(draft).text}\n\nand then some`)).toBeNull();
  });
});
