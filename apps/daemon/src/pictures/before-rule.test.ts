import { PicturesNeed } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { beforeAllowed, beforeHoldsSession, type BeforeFacts } from './before-rule';

const fresh: BeforeFacts = {
  inPass: false,
  inCopy: false,
  turns: 0,
  sessions: 0,
  keptWorkSha: null,
  passTurns: 0,
  passKeptWork: false,
  need: null,
  copyRunsApp: true,
  ruleSaysPictures: true,
};

describe('the before rule', () => {
  it('asks a pass page only while no task of its pass has started', () => {
    const pass = { ...fresh, inPass: true, need: PicturesNeed.None };
    expect(beforeAllowed(pass)).toBe(true);
    expect(beforeAllowed({ ...pass, passTurns: 1 })).toBe(false);
    expect(beforeAllowed({ ...pass, passKeptWork: true })).toBe(false);
    expect(beforeHoldsSession(pass)).toBe(false);
  });

  it('shoots a copy task the judge marks pictures, or the rule does with no answer, and holds its session', () => {
    const copy = { ...fresh, inCopy: true };
    const judged = { ...copy, need: PicturesNeed.Pictures };
    expect(beforeAllowed(judged)).toBe(true);
    expect(beforeHoldsSession(judged)).toBe(true);
    expect(beforeAllowed(copy)).toBe(true);
    expect(beforeHoldsSession(copy)).toBe(true);
    expect(beforeAllowed({ ...copy, ruleSaysPictures: false })).toBe(false);
    expect(beforeAllowed({ ...judged, need: PicturesNeed.None })).toBe(false);
    // Copies that run no app are shot from the shared app, which the launch's cap bounds.
    const noApp = { ...copy, copyRunsApp: false };
    expect(beforeAllowed(noApp)).toBe(true);
    expect(beforeHoldsSession(noApp)).toBe(false);
    expect(beforeAllowed({ ...judged, sessions: 1 })).toBe(false);
  });

  it('asks a task in Your folder by today rule unless the judge said none', () => {
    expect(beforeAllowed(fresh)).toBe(true);
    expect(beforeHoldsSession(fresh)).toBe(false);
    expect(beforeAllowed({ ...fresh, need: PicturesNeed.None })).toBe(false);
    expect(beforeAllowed({ ...fresh, keptWorkSha: 'abc' })).toBe(false);
  });
});
