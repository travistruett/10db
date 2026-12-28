import { mintId, type ConversationDeltaFrame, type ToolCallView } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createLiveBuffers } from './live-buffers';

describe('createLiveBuffers', () => {
  it('sends the real view of a call that replaces its provisional one, though its kind and title match', () => {
    const frames: ConversationDeltaFrame[] = [];
    const buffers = createLiveBuffers({
      conversationId: mintId('Conversation'),
      clock: new ManualClock(),
      send: (frame) => frames.push(frame),
    });
    const view = (command: string): ToolCallView => ({
      id: 'toolu_1',
      harnessTool: 'Bash',
      status: 'running',
      title: 'echo one',
      startedAt: '2026-12-20T10:00:00.000Z',
      durationMs: null,
      parentId: null,
      refusal: null,
      deniedBy: null,
      limit: null,
      soft: null,
      failure: null,
      kind: 'command',
      command,
      description: null,
      cwd: null,
      outputTail: '',
      outputBytes: 0,
      exitCode: null,
    });
    buffers.call(view('echo one'), undefined, true);
    // The same first line, so the same title: only the provisional flag tells the real view apart.
    buffers.call(view('echo one\necho two'), undefined, false);
    buffers.call(view('echo one\necho two'), undefined, false);
    expect(
      frames.map((f) => (f.callPatch?.view?.kind === 'command' ? f.callPatch.view.command : null)),
    ).toEqual(['echo one', 'echo one\necho two']);
  });
});
