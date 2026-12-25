import {
  BuilderOwns,
  InboxState,
  SkipKind,
  SkipSource,
  Urgency,
  type InboxItemId,
} from '@10db/contracts';
import {
  createTestStore,
  insertSession,
  insertTask,
  insertWorkstream,
  listInbox,
  recordDoubtBlocked,
  recordSkip,
  type Json,
  type OpenFlagRow,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { closeSkippedCardsThatTell } from '../delivery';
import { createEventBus, createStateStore } from '../events';
import {
  BY_ANSWER,
  CardTier,
  createInboxService,
  decidedByBuilder,
  decidedByRule,
  flagCard,
  turnSettingUpCardsToStatus,
} from '../inbox';
import { noticeTypeOf, resolveNoticeCards } from './notice-sweep';

// Value: protects=old open cards of a kind that became a notice are swept and an ask sharing its fold key prefix is not;
// fails_when=a sweep row matches a card the builder must still answer; why_new=pure rule table (core: what reaches the builder);
// no_claim=the sweep's writes at start.

const card = (title: string, foldKey: string | null): OpenFlagRow => ({
  id: 'inb_1' as InboxItemId,
  foldKey,
  title,
  body: '',
  optionCount: 0,
  tier: null,
});

describe('noticeTypeOf', () => {
  it.each([
    [
      'a failed Radar run is a notice',
      card('Radar run failed: no report', 'radar-report:run_1'),
      'radar-run-failed',
    ],
    [
      'an old Radar report-ready card is a notice',
      card('Report ready: caching', 'radar-report:run_1'),
      'radar-report-ready',
    ],
    [
      'an old agent-os difference card is a notice',
      card('agent-os and Knowledge differ on 2 principles', 'agent-os-differs'),
      'agent-os-differs',
    ],
    [
      'an old app-start card is a notice',
      card("shop's app did not start", 'app-start:prj_1'),
      'app-start-failed',
    ],
    [
      'the App setup failed card stays an ask',
      card('App setup failed for shop: setup', 'onboarding:prj_1'),
      null,
    ],
    [
      'an old Docker-on card is a notice',
      card('Docker is on for app', 'docker-on:prj_1'),
      'docker-on',
    ],
    [
      'the Docker-needed card stays an ask',
      card('app may need Docker', 'docker-needed:prj_1'),
      null,
    ],
    [
      'an old Auto-start limit card is a notice',
      card('Auto-start reached today’s limit in app', 'auto-start-limit:prj_1:2026-12-10:2'),
      'auto-start-limit',
    ],
    [
      'an old Gatekeeper card is a notice',
      card('Let 10db’s work skip Gatekeeper’s per-program scan', 'machine-gatekeeper-scan'),
      'gatekeeper-scan',
    ],
    [
      'a claimed-file card the builder asked for stays an ask',
      card('A task wrote in files another task holds', 'stray-write:prj_1:src/ui/a.tsx'),
      null,
    ],
    ['an unrelated card is not swept', card('Stuck: a run', 'stuck:run:wst_1'), null],
  ])('%s', (_name, input, expected) => {
    expect(noticeTypeOf(input)).toBe(expected);
  });
});

describe('the start sweeps over cards an earlier daemon left open', () => {
  let close: () => void = () => undefined;
  afterEach(() => {
    close();
  });

  // Value: protects=an old open card that only told is closed at start while one that asks the builder stays;
  // fails_when=a sweep closes a skipped listing with a doubt or a config, or a failed set-up, or leaves one that only tells;
  // why_new=core: what reaches the builder; no_claim=the cards a new run raises.
  it('closes the cards that only tell, keeps the ones that ask, and a second start changes nothing', () => {
    const world = createTestStore();
    close = world.close;
    const state = createStateStore(world.store, createEventBus());
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    const { project, workstream } = seedWorkstream(world.store);
    const other = (title: string) => {
      const task = world.store.write((ctx) =>
        insertTask(ctx, project.id, { title, acceptanceCriteria: ['x'], areas: ['api'] }),
      ).value;
      return world.store.write((ctx) =>
        insertWorkstream(ctx, task.id, { first: { model: 'claude-sonnet-5-5', effort: 'medium' } }),
      ).value;
    };
    const doubted = other('Doubted');
    const skip = (workstreamId: typeof workstream.id) =>
      world.store.write((ctx) => {
        const session = insertSession(ctx, {
          workstreamId,
          provider: 'claude',
          model: 'sonnet',
          effort: 'medium',
          mode: 'managed',
          mcpTokenHash: `h-${workstreamId}`,
        });
        const recorded = recordSkip(ctx, {
          workstreamId,
          sessionId: session.id,
          toolName: 'Bash',
          toolUseId: `t-${workstreamId}`,
          callKey: `c-${workstreamId}`,
          summary: 'a call',
          kind: SkipKind.Classifier,
          limit: null,
          reason: 'unsure',
          source: SkipSource.Guard,
        });
        return { session, recorded };
      }).value;
    const told = skip(workstream.id);
    const asked = skip(doubted.id);
    world.store.write((ctx) => {
      recordDoubtBlocked(ctx, {
        workstreamId: doubted.id,
        sessionId: asked.session.id,
        reason: 'x',
      });
    });
    const old = (key: string, title: string, detail: Record<string, Json>) =>
      state.write((ctx) =>
        flagCard(ctx, {
          projectId: project.id,
          tier: CardTier.Ask,
          urgency: Urgency.Normal,
          closesWhen: BY_ANSWER,
          decision: decidedByBuilder(BuilderOwns.Guardrails),
          workstreamId: null,
          title,
          body: 'old format',
          foldKey: key,
          detail,
          brief: { happened: 'a', yours: 'b', did: ['c'], ifLeft: 'd' },
        }),
      );
    const listing = (
      id: typeof workstream.id,
      skipId: string | null,
      extra: Record<string, Json> = {},
    ) => ({
      skippedRun: id,
      skipIds: skipId === null ? [] : [skipId],
      ...extra,
    });
    const tells = old(
      'skipped:a',
      'Skipped while you were away: One',
      listing(workstream.id, told.recorded),
    );
    const doubt = old(
      'skipped:b',
      'Skipped while you were away: Two',
      listing(doubted.id, asked.recorded),
    );
    const config = old(
      'skipped:c',
      'Skipped while you were away: Three',
      listing(workstream.id, told.recorded, { listsConfig: true }),
    );
    const failedSetUp = old('onboarding:p1', 'App setup failed for P: the page', {});
    const proof = old('onboarding:p2', "P's app is set up", {});
    const ruleAsks = old('rule-asks:p', 'Rules asking now', {});
    const changed = old('onboarding:p4:file-changed', '10db.json changed', {});
    // The cards a new daemon raises for the same matters are statuses, and no start closes them.
    const status = (key: string, title: string) =>
      state.write((ctx) =>
        flagCard(ctx, {
          projectId: project.id,
          tier: CardTier.Status,
          urgency: Urgency.Normal,
          closesWhen: { by: 'withdrawn', when: 'a newer run ends' },
          decision: decidedByRule(),
          workstreamId: null,
          title,
          body: 'new format',
          foldKey: key,
        }),
      );
    const provedStatus = status('onboarding:p3', "P's app is set up");
    const changedStatus = status('onboarding:p3:file-changed', '10db.json changed');

    const start = () =>
      closeSkippedCardsThatTell(world.store.db, inbox) +
      resolveNoticeCards(world.store.db, inbox) +
      turnSettingUpCardsToStatus(state);
    expect(start()).toBe(4);
    const stillOpen = listInbox(world.store.db, { states: [InboxState.Open] }).map((i) => i.id);
    expect(stillOpen.sort()).toEqual(
      [doubt.id, config.id, failedSetUp.id, provedStatus.id, changedStatus.id].sort(),
    );
    expect([tells.id, proof.id, ruleAsks.id, changed.id].some((id) => stillOpen.includes(id))).toBe(
      false,
    );
    expect(start()).toBe(0);
  });
});
