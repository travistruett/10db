import type { InboxItemId } from '@10db/contracts';
import type { OpenFlagRow } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { noticeTypeOf } from './notice-sweep';

// Value: protects=old open cards of a kind that became a notice are swept and an ask sharing its fold key prefix is not;
// fails_when=a sweep row matches a card the builder must still answer; why_new=pure rule table (core: what reaches the builder);
// no_claim=the sweep's writes at start.

const card = (title: string, foldKey: string | null): OpenFlagRow => ({
  id: 'inb_1' as InboxItemId,
  foldKey,
  title,
  body: '',
  optionCount: 0,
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
    ['an unrelated card is not swept', card('Stuck: a run', 'stuck:run:wst_1'), null],
  ])('%s', (_name, input, expected) => {
    expect(noticeTypeOf(input)).toBe(expected);
  });
});
