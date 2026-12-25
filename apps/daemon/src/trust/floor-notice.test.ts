import { JudgeKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { FloorReason, floorNoticeText, floorReason } from './floor-notice';

describe('floorReason', () => {
  it("falls to 10db's rules when the setting is off, or when neither auto mode nor a ready judge runs", () => {
    // Who judges the session comes from its capabilities: auto mode on a plan or key whose model it supports,
    // 10db's judge for an old or unreadable model and for every Codex harness.
    const rows: [string, JudgeKind, boolean, boolean, FloorReason | null][] = [
      ['auto mode judges, setting on', JudgeKind.Native, true, false, null],
      ['auto mode judges, setting off', JudgeKind.Native, false, true, FloorReason.Setting],
      ["10db's judge, ready", JudgeKind.Tendb, true, true, null],
      ["10db's judge, not ready", JudgeKind.Tendb, true, false, FloorReason.NoJudge],
      ["10db's judge, setting off", JudgeKind.Tendb, false, true, FloorReason.Setting],
      ['the rules floor itself, not ready', JudgeKind.Rules, true, false, FloorReason.NoJudge],
    ];
    for (const [name, judge, autoMode, tendbReady, expected] of rows) {
      expect.soft(floorReason({ judge, autoMode, tendbReady }), name).toBe(expected);
    }
  });
});

describe('floorNoticeText', () => {
  it('says why the rules judge the session', () => {
    const rows: [string, FloorReason, boolean, string][] = [
      [
        'the setting',
        FloorReason.Setting,
        true,
        `10db's rules judge this session, not auto mode: "Lanes decide routine permissions" is off in Settings. A call those rules can't settle waits on a card.`,
      ],
      [
        'no judge, attended',
        FloorReason.NoJudge,
        true,
        "10db's rules judge this session: 10db's judge needs an account that can power Decisions and its Limits switch on in Settings › Decisions. A call those rules can't settle waits on a card.",
      ],
      [
        'no judge, in a lane',
        FloorReason.NoJudge,
        false,
        "10db's rules judge this session: 10db's judge needs an account that can power Decisions and its Limits switch on in Settings › Decisions. A call those rules can't settle is skipped, not asked about.",
      ],
      [
        'the setting, in a lane',
        FloorReason.Setting,
        false,
        `10db's rules judge this session, not auto mode: "Lanes decide routine permissions" is off in Settings. A call those rules can't settle is skipped, not asked about.`,
      ],
      [
        'left auto mode, in a lane',
        FloorReason.LeftAutoMode,
        false,
        "Claude Code stopped running in auto mode during this session, so 10db's rules judge its calls from here. A call those rules can't settle is skipped, not asked about.",
      ],
      [
        'the judge unavailable',
        FloorReason.JudgeUnavailable,
        false,
        "10db's judge didn't answer (No answer within 4 s), so 10db's rules judge calls until it answers again.",
      ],
      [
        'left auto mode',
        FloorReason.LeftAutoMode,
        true,
        "Claude Code stopped running in auto mode during this session, so 10db's rules judge its calls from here. A call those rules can't settle waits on a card.",
      ],
    ];
    for (const [name, reason, attended, text] of rows) {
      expect
        .soft(floorNoticeText(reason, { attended, detail: 'No answer within 4 s' }), name)
        .toBe(text);
    }
  });
});
