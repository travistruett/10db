import { describe, expect, it } from 'vitest';
import { ACT_NEEDS_PRIMARY_SOURCE, FileReportInput } from './research';

const finding = (verdict: 'act' | 'try', kind: 'primary' | 'lead') => ({
  verdict,
  title: 'Use the new cache header',
  lenses: ['speed'],
  size: 'small',
  confidence: 'high',
  whatChanged: 'The CDN added a header.',
  whereItTouches: 'apps/web/server.ts',
  ifYouDo: 'Pages load faster.',
  ifYouDont: 'Nothing breaks.',
  nextStep: 'Set the header.',
  evidencePaths: ['apps/web/server.ts'],
  sources: [{ url: 'https://example.com/changelog', title: 'Changelog', kind }],
});
const report = (findings: unknown[]) => ({
  name: 'One header change',
  brief: 'One thing.',
  findings,
  claims: [],
  setAside: [],
});

describe('FileReportInput', () => {
  it('refuses an act finding with no primary source and takes a try with a lead', () => {
    const refused = FileReportInput.safeParse(report([finding('act', 'lead')]));
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe(ACT_NEEDS_PRIMARY_SOURCE);
    expect(FileReportInput.safeParse(report([finding('act', 'primary')])).success).toBe(true);
    expect(FileReportInput.safeParse(report([finding('try', 'lead')])).success).toBe(true);
  });
});
