import { ChatId, ConversationOwnerKind } from '@10db/contracts';
import { conversationOf, listItems, listResearchFindings } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { silentLogger } from '../src/log';
import { createRadarRuns } from '../src/radar/runs';
import { createRadarTriage } from '../src/radar/triage';
import { chatWorld, type ChatWorld } from './chat-world';

// Discuss goes back to the discussion a finding or a report already has, even after its tab is closed, and starts
// no turn of its own, on a real store and the real chat service.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

it('Discuss on a finding or a report returns its chat, closed tab or not, and makes no second one', async () => {
  w = chatWorld();
  const runs = createRadarRuns({
    state: w.state,
    clock: w.clock,
    log: silentLogger,
    engine: {
      queued: () => undefined,
      unretire: () => undefined,
      retire: () => Promise.resolve(),
      stop: () => Promise.resolve(),
    },
    inbox: { flag: () => undefined, notice: () => undefined },
  });
  const unused = (): never => {
    throw new Error('not used by Discuss');
  };
  const triage = createRadarTriage(
    {
      state: w.state,
      services: { createTask: unused, recordDecision: unused, createPrinciple: unused },
      chat: w.chat,
      changed: () => undefined,
      archived: () => undefined,
    },
    () => [],
  );
  const started = runs.start({ text: 'Is caching worth it?', projects: { ids: [w.project.id] } });
  const radar = conversationOf(w.state.db, { kind: ConversationOwnerKind.Radar, id: started.id });
  if (radar === null) throw new Error('no conversation');
  runs.fileReport(radar.id, {
    name: 'Caching',
    brief: 'One thing to try.',
    findings: [
      {
        verdict: 'try',
        title: 'Cache the index',
        lenses: ['speed'],
        size: 'small',
        confidence: 'medium',
        whatChanged: 'A new cache API.',
        whereItTouches: 'src/api',
        ifYouDo: 'Faster.',
        ifYouDont: 'Same.',
        nextStep: 'Try it.',
        evidencePaths: ['src/api/index.ts'],
        projectId: w.project.id,
        sources: [{ url: 'https://example.com/a', title: 'A post', kind: 'lead' }],
      },
    ],
    claims: [{ claim: 'It caches', url: 'https://example.com/a' }],
    setAside: [],
  });
  const [finding] = listResearchFindings(w.state.db, started.id);
  if (finding === undefined) throw new Error('no finding');

  const first = triage.discuss(finding.id, {});
  const report = triage.discussReport(started.id, {});
  expect(triage.discuss(finding.id, {}).chatId).toBe(first.chatId);
  expect(triage.discussReport(started.id, {}).chatId).toBe(report.chatId);

  // Closing a discussion's tab archives nothing, so Discuss still goes back to it.
  await w.chat.patch(ChatId.parse(first.chatId), { tabPosition: null });
  await w.chat.patch(report.chatId, { tabPosition: null });
  expect(w.chat.open()).toEqual([]);
  expect(triage.discuss(finding.id, {}).chatId).toBe(first.chatId);
  expect(triage.discussReport(started.id, {}).chatId).toBe(report.chatId);

  // Neither chat has a message: the setup waits for the builder's first one.
  for (const id of [first.chatId, report.chatId]) {
    expect(listItems(w.state.db, w.chat.get(ChatId.parse(id)).conversationId)).toEqual([]);
  }
});
