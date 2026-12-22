import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  builderStatuses,
  cardBuilders,
  unansweredBuilders,
  undeclaredBuilders,
  unbriefedBuilders,
} from './card-builders';
import { repoRoot } from './workspace';

/** Daemon source whose card builders are checked; a test's fixtures are compiled against the same types. */
const SOURCE = 'apps/daemon/src/**/*.ts';

/**
 * Builder cards not yet converted to open with a brief, as the number each file raises. Empty once every
 * builder card has one.
 */
const NOT_YET_BRIEFED: Readonly<Record<string, number>> = {
  'apps/daemon/src/delivery/skipped-card.ts': 1,
};

/**
 * Cards that ask with no `options` in their literal, as the number each file raises: their answers come from a
 * spread, or are still missing.
 */
const NOT_YET_ANSWERED: Readonly<Record<string, number>> = {
  'apps/daemon/src/delivery/cards.ts': 1,
  'apps/daemon/src/delivery/copy-landing-cards.ts': 3,
  'apps/daemon/src/runner/runner.ts': 1,
  'apps/daemon/src/watcher/watcher.ts': 4,
};

/** Builders that insert a card of their own instead of a flag literal; each must call `withBrief`. */
const BRIEFED_WITHOUT_FLAG: readonly string[] = [
  'apps/daemon/src/acceptance/card.ts',
  'apps/daemon/src/inbox/permission-broker.ts',
  'apps/daemon/src/inbox/read-request.ts',
  'apps/daemon/src/knowledge/proposals.ts',
  'apps/daemon/src/watchpoints/proposal.ts',
  'apps/daemon/src/mcp/tools.ts',
  'apps/daemon/src/mcp/chain-question.ts',
  'apps/daemon/src/pass/shared-ask.ts',
  'apps/daemon/src/review-links/feedback-card.ts',
  'apps/daemon/src/runner/builder-check.ts',
  'apps/daemon/src/runner/plan-approval.ts',
  'apps/daemon/src/runner/pass-check.ts',
  'apps/daemon/src/watchpoints/card.ts',
];

/** Permission cards not yet converted to open with a brief, as the number each file raises. */
const PERMISSION_NOT_YET_BRIEFED: Readonly<Record<string, number>> = {
  'apps/daemon/src/chat/tools.ts': 1,
};

describe('every card builder declares its decider', () => {
  it('finds a builder that declares none and passes one that does', () => {
    const bare = `export const a = { tier: CardTier.Ask, urgency: Urgency.High, title: 'x' };`;
    const declared = `export const a = {
      tier: CardTier.Status,
      closesWhen: BY_ANSWER,
      decision: decidedByBuilder(BuilderOwns.YourHands),
      body: \`\${one} { two\`,
      nested: { decision: 'not this one' },
    };`;
    const decidedInside = `export const a = { tier: CardTier.Ask, nested: { decision: 'inner' } };`;
    const notice = `postNotice(ctx, { tier: CardTier.Notice, line: 'told' });`;
    expect(undeclaredBuilders(bare)).toHaveLength(1);
    expect(undeclaredBuilders(declared)).toHaveLength(0);
    expect(undeclaredBuilders(decidedInside)).toHaveLength(1);
    expect(cardBuilders(notice)).toHaveLength(0);
  });

  it('holds for every card builder in the daemon', () => {
    const undeclared = globSync(SOURCE, { cwd: repoRoot })
      .filter((file) => !file.endsWith('.test.ts'))
      .flatMap((file) =>
        undeclaredBuilders(readFileSync(`${repoRoot}/${file}`, 'utf8')).map(
          (builder) => `${file}:${String(builder.line)}`,
        ),
      );
    expect(undeclared, 'card builders with no `decision` (who decides the card)').toEqual([]);
  });

  it('finds a builder card that has no brief and passes one that has', () => {
    const bare = `export const a = { tier: CardTier.Ask, decision: decidedByBuilder(BuilderOwns.YourHands), title: 'x' };`;
    const briefed = `export const a = {
      tier: CardTier.Ask,
      decision: decidedByBuilder(BuilderOwns.YourHands),
      brief: { happened: 'x' },
    };`;
    const briefInside = `export const a = { tier: CardTier.Ask, decision: decidedByBuilder(BuilderOwns.Money), nested: { brief: 1 } };`;
    const rule = `export const a = { tier: CardTier.Ask, decision: decidedByRule() };`;
    expect(unbriefedBuilders(bare)).toHaveLength(1);
    expect(unbriefedBuilders(briefed)).toHaveLength(0);
    expect(unbriefedBuilders(briefInside)).toHaveLength(1);
    expect(unbriefedBuilders(rule)).toHaveLength(0);
  });

  it('holds: every builder card opens with a brief, bar the files still being converted', () => {
    const unbriefed: Record<string, number> = {};
    for (const file of globSync(SOURCE, { cwd: repoRoot })) {
      if (file.endsWith('.test.ts')) continue;
      const count = unbriefedBuilders(readFileSync(`${repoRoot}/${file}`, 'utf8')).length;
      if (count !== 0) unbriefed[file] = count;
    }
    // Converting a file lowers its number here; a number that is too high fails as much as one too low, so the
    // list only ever shrinks and a new builder card with no brief fails at once.
    expect(
      unbriefed,
      'builder cards with no `brief`, by file (fix the card, not this list)',
    ).toEqual(NOT_YET_BRIEFED);
  });

  it('holds: the builders that raise a card with no flag literal write a brief', () => {
    const missing = BRIEFED_WITHOUT_FLAG.filter(
      (file) => !/\bwithBrief\(/.test(readFileSync(`${repoRoot}/${file}`, 'utf8')),
    );
    expect(missing, 'files that raise a builder card and never call withBrief').toEqual([]);

    // A file that raises several permission cards writes a brief for each, not one for the first.
    const unbriefed: Record<string, number> = {};
    for (const file of globSync(SOURCE, { cwd: repoRoot })) {
      if (file.endsWith('.test.ts')) continue;
      const source = readFileSync(`${repoRoot}/${file}`, 'utf8');
      const raised = source.match(/\bkind: (?:'permission'|InboxKind\.Permission)/g)?.length ?? 0;
      const briefed = source.match(/\bwithBrief\(/g)?.length ?? 0;
      if (raised > briefed) unbriefed[file] = raised - briefed;
    }
    expect(
      unbriefed,
      'permission cards with no `withBrief`, by file (fix the card, not this list)',
    ).toEqual(PERMISSION_NOT_YET_BRIEFED);
  });

  it('holds: a card that asks gives its answers, bar the files still being converted', () => {
    const bare = `export const a = { tier: CardTier.Ask, closesWhen: BY_ANSWER, title: 'x' };`;
    const answered = `export const a = { tier: CardTier.Ask, closesWhen: BY_ANSWER, options: [KEEP] };`;
    const offered = `export const a = { tier: CardTier.Ask, closesWhen: BY_ANSWER, ...worktreeOffer(batch) };`;
    const status = `export const a = { tier: CardTier.Status, closesWhen: BY_ANSWER };`;
    expect([bare, answered, offered, status].map((src) => unansweredBuilders(src).length)).toEqual([
      1, 0, 0, 0,
    ]);

    const unanswered: Record<string, number> = {};
    for (const file of globSync(SOURCE, { cwd: repoRoot })) {
      if (file.endsWith('.test.ts')) continue;
      const count = unansweredBuilders(readFileSync(`${repoRoot}/${file}`, 'utf8')).length;
      if (count !== 0) unanswered[file] = count;
    }
    expect(
      unanswered,
      'cards that ask and give no `options`, by file (give the card its answers, not this list)',
    ).toEqual(NOT_YET_ANSWERED);
  });

  it('finds a status that names the builder as its decider', () => {
    const status = `export const a = { tier: CardTier.Status, decision: decidedByBuilder(BuilderOwns.OutOfMoves) };`;
    const rule = `export const a = { tier: CardTier.Status, decision: decidedByRule() };`;
    const ask = `export const a = { tier: CardTier.Ask, decision: decidedByBuilder(BuilderOwns.YourHands) };`;
    expect(builderStatuses(status)).toHaveLength(1);
    expect(builderStatuses(rule)).toHaveLength(0);
    expect(builderStatuses(ask)).toHaveLength(0);
  });

  it("holds: no status card in the daemon is the builder's", () => {
    const builderStatus = globSync(SOURCE, { cwd: repoRoot })
      .filter((file) => !file.endsWith('.test.ts'))
      .flatMap((file) =>
        builderStatuses(readFileSync(`${repoRoot}/${file}`, 'utf8')).map(
          (builder) => `${file}:${String(builder.line)}`,
        ),
      );
    expect(
      builderStatus,
      'status cards that name the builder (an ask, or a rule with an escalation)',
    ).toEqual([]);
  });
});
