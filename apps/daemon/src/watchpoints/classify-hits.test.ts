import { WatchpointChange, WatchpointFileStatus, WatchpointLoudness } from '@10db/contracts';
import type { WatchpointDetail, WatchpointHit } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { classifyHits } from './classify-hits';

const extra = (path: string): WatchpointHit['files'][number] => ({
  path,
  status: WatchpointFileStatus.Modified,
  added: 1,
  removed: 0,
  clipped: false,
  patch: '',
});

const hit = (sql: string, more: string[] = []): WatchpointHit => ({
  watchpoint: {
    key: 'migrations',
    label: 'Migrations',
    why: '',
    guidance: '',
    loudness: WatchpointLoudness.Ask,
  },
  files: [
    ...more.map(extra),
    {
      path: 'db/0001.sql',
      status: WatchpointFileStatus.Added,
      added: 1,
      removed: 0,
      clipped: false,
      patch: `diff --git a/db/0001.sql b/db/0001.sql\n@@ -0,0 +1 @@\n+${sql}\n`,
    },
  ],
});

describe('classifyHits', () => {
  it('quiets an additive hit to Show only for a watchpoint that opted in', () => {
    const detail: WatchpointDetail = {
      hits: [hit('CREATE TABLE a (id text);'), hit('DROP TABLE b;')],
      head: 'h',
      skipped: null,
    };
    const optedIn = classifyHits(detail, [{ key: 'migrations', cardOnlyOnRisky: true }]);
    expect(optedIn.hits.map((h) => [h.change, h.watchpoint.loudness])).toEqual([
      [WatchpointChange.Additive, WatchpointLoudness.Show],
      [WatchpointChange.Risky, WatchpointLoudness.Ask],
    ]);
    const asBefore = classifyHits(detail, [{ key: 'migrations', cardOnlyOnRisky: false }]);
    expect(asBefore.hits.map((h) => h.watchpoint.loudness)).toEqual(['ask', 'ask']);
  });

  it('is additive only when every file was classed: an unclassed file keeps the loudness', () => {
    const sql = 'CREATE TABLE a (id text);';
    const detail: WatchpointDetail = {
      hits: [
        hit(sql, ['db/seed.ts']),
        hit(sql, ['db/meta/0001_snapshot.json']),
        hit(sql, ['packages/contracts/generated/x.schema.json']),
      ],
      head: 'h',
      skipped: null,
    };
    const out = classifyHits(detail, [{ key: 'migrations', cardOnlyOnRisky: true }]);
    expect(out.hits.map((h) => [h.change, h.watchpoint.loudness])).toEqual([
      [WatchpointChange.Unknown, WatchpointLoudness.Ask],
      [WatchpointChange.Additive, WatchpointLoudness.Show],
      [WatchpointChange.Additive, WatchpointLoudness.Show],
    ]);
  });

  it('marks a hit unknown, keeping the reading, when its class cannot be read', () => {
    const bad = { ...hit('CREATE TABLE a (id text);'), files: null } as unknown as WatchpointHit;
    const seen: string[] = [];
    const out = classifyHits(
      { hits: [bad, hit('CREATE TABLE a (id text);')], head: 'h', skipped: null },
      [{ key: 'migrations', cardOnlyOnRisky: true }],
      (key) => seen.push(key),
    );
    expect(out.hits.map((h) => h.change)).toEqual([
      WatchpointChange.Unknown,
      WatchpointChange.Additive,
    ]);
    expect(seen).toEqual(['migrations']);
  });
});
