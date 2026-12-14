import { BatchDto, fitNotice } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { migrationNotices, repairNotice, uncarriedIn, type Repair } from './notices';

describe('the line of a fix waiting for tomorrow', () => {
  it('keeps only whole job links when they overflow it, and says where the rest are', () => {
    const prUrl = 'https://github.com/acme/widgets/pull/12';
    const checks = Array.from({ length: 12 }, (_, i) => ({
      name: `e2e (shard ${String(i + 1)})`,
      url: `https://github.com/acme/widgets/actions/runs/15234567890/job/${String(42345678901 + i)}`,
    }));
    const repairs = new Map<string, Repair>(
      checks.map((c) => [c.name, { kind: 'fix', title: 'Fix CI', waitsForTomorrow: true }]),
    );
    // Only the pull request's link is read from the batch.
    const batch = BatchDto.pick({ prUrl: true }).parse({ prUrl }) as BatchDto;

    const notice = repairNotice(batch, 'a'.repeat(40), checks, repairs);
    if (notice === null) throw new Error('no notice');
    const { line } = fitNotice(notice);

    expect(line).toContain('waiting for tomorrow');
    const links: string[] = line.match(/https:[^\s,;]+/g) ?? [];
    const jobLinks = links.filter((link) => link !== prUrl);
    expect(jobLinks.length).toBeGreaterThan(0);
    for (const link of jobLinks) expect(checks.map((c) => c.url)).toContain(link);
    expect(line).toContain(`${String(checks.length - jobLinks.length)} more on ${prUrl}`);
    for (const check of checks) expect(notice.body).toContain(check.url);
  });
});

describe('the renumbered migrations notice', () => {
  const lines = (notice: { readonly record?: string | undefined }): unknown =>
    JSON.parse(notice.record ?? '[]');

  it('replaces the line of a migration renumbered again from the same tag', () => {
    const first = migrationNotices.renumbered(undefined, [{ from: '0042_x', to: '0043_x' }]);
    const again = migrationNotices.renumbered(first, [{ from: '0042_x', to: '0044_x' }]);

    expect(lines(again)).toEqual([{ from: '0042_x', to: '0044_x' }]);
    expect(again.line).toContain('1 of this work');
    expect(again.body).toContain('0042_x → 0044_x');
    expect(again.body).not.toContain('0043_x');
  });

  it('keeps one line when the same renumbering is told twice', () => {
    const first = migrationNotices.renumbered(undefined, [{ from: '0042_x', to: '0043_x' }]);
    const again = migrationNotices.renumbered(first, [{ from: '0042_x', to: '0043_x' }]);

    expect(lines(again)).toEqual([{ from: '0042_x', to: '0043_x' }]);
  });

  it('still follows a migration moved on from the tag it holds now', () => {
    const first = migrationNotices.renumbered(undefined, [{ from: '0042_x', to: '0043_x' }]);
    const again = migrationNotices.renumbered(first, [{ from: '0043_x', to: '0044_x' }]);

    expect(lines(again)).toEqual([{ from: '0042_x', to: '0044_x' }]);
  });
});

describe('reading the lost-migrations notice', () => {
  const stored = migrationNotices.uncarried([{ tag: '0001_x', at: 'abc' }]);

  it('reads the list, and an empty one when there is no notice', () => {
    expect(uncarriedIn(stored)).toEqual([{ tag: '0001_x', at: 'abc' }]);
    expect(uncarriedIn(undefined)).toEqual([]);
  });

  it('answers null, not an empty list, when the notice has no list it can read', () => {
    expect(
      uncarriedIn({ key: stored.key, tone: stored.tone, line: stored.line, body: stored.body }),
    ).toBeNull();
    expect(uncarriedIn({ ...stored, record: 'not json' })).toBeNull();
    expect(uncarriedIn({ ...stored, record: '{"tag":"0001_x"}' })).toBeNull();
  });
});
