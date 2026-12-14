import { AssumptionOutcome, InboxKind, mintId } from '@10db/contracts';
import type { MorningInputs } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { morningSections } from './morning-sections';

describe('morningSections', () => {
  it('says what was answered for an assumption, and never that a lane that followed it was overridden', () => {
    const projectId = mintId('Project');
    const row = (
      outcome: AssumptionOutcome,
      answer: string,
    ): MorningInputs['assumptions'][number] => ({
      projectId,
      taskId: mintId('Task'),
      question: 'Which notice period applies?',
      assumed: 'Thirty days',
      answer,
      changeTaskId: null,
      outcome,
    });
    const [told, kept] = morningSections({
      projects: [],
      cards: [],
      openAsks: [],
      accountUse: [],
      assumptions: [
        row(AssumptionOutcome.OverriddenTold, 'Sixty days'),
        row(AssumptionOutcome.Kept, 'Thirty days'),
      ],
    }).assumptions;

    expect(told?.fact).toContain('answered «Sixty days»');
    expect(told?.fact).not.toContain('overridden');
    expect(kept?.fact).toContain('answered «Thirty days»');
  });

  it('lists a card that only names changed settings apart from the skipped runs', () => {
    const projectId = mintId('Project');
    const card = (title: string): MorningInputs['cards'][number] => ({
      projectId,
      kind: InboxKind.Flag,
      foldKey: `skipped:${mintId('Workstream')}:none:none`,
      title,
      ask: true,
      createdAt: '2026-12-13T02:00:00.000Z',
    });
    const sections = morningSections({
      projects: [],
      cards: [card('Settings changed in Alpha'), card('Skipped while you were away: Beta')],
      openAsks: [],
      accountUse: [],
      assumptions: [],
    });

    expect(sections.skipped.map((line) => line.title)).toEqual([
      'Skipped while you were away: Beta',
    ]);
    expect(sections.settingsChanged.map((line) => line.title)).toEqual([
      'Settings changed in Alpha',
    ]);
  });
});
