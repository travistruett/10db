import { Answerer, PermissionChoice } from '@10db/contracts';
import { listInbox } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { brokerPrepare } from './broker-prepare';
import { chatWorld, type ChatWorld } from './chat-world';
import { tempDir, waitFor, type TempDir } from './fixtures';

// A chat's command that names a host the project doesn't list, through the real hooks and broker.

let w: ChatWorld;
let checkout: TempDir;
afterEach(async () => {
  await w.close();
  checkout.cleanup();
});

it('asks about an unlisted host, and hands a listed one on with no card', async () => {
  checkout = tempDir('host-card');
  w = chatWorld({ prepare: brokerPrepare(() => w), checkout: checkout.path });
  const chat = w.open();
  const command = 'curl -sS https://cdn.playwright.dev/builds.json';
  const call = {
    toolName: 'Bash',
    input: { command, allowed_domains: ['cdn.playwright.dev:443'] },
  };
  const seen: unknown[] = [];
  w.adapter.shapeBehaviour = async (turn) => {
    seen.push(turn.guard({ ...call, toolUseId: 'tool-1' }).decision);
    const decision = turn.spec.canUseTool({
      ...call,
      toolUseId: 'tool-1',
      escalated: false,
      signal: turn.signal,
    });
    const card = await waitFor(() => listInbox(w.state.db, { states: ['OPEN'] })[0]);
    seen.push(card.title, card.body.includes(command));
    w.inbox.answer(card.id, { choice: PermissionChoice.AllowProject });
    seen.push((await decision).behavior);
    // The rule the answer stored counts from the next command on, which goes to the judge as any other does.
    seen.push(turn.guard({ ...call, toolUseId: 'tool-2' }));
    return { text: 'Done.' };
  };
  w.chat.send(
    chat.conversationId,
    { text: 'Read the list of browser builds.', mentions: [], pictures: [] },
    Answerer.Builder,
  );
  await w.engine.settled(chat.conversationId);
  expect(seen).toEqual([
    'ask',
    expect.stringContaining('cdn.playwright.dev'),
    true,
    'allow',
    { decision: 'allow' },
  ]);
});
