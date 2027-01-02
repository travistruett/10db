import { BasisKind, InterviewRecordType, type InterviewEvidence } from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import { PRINCIPLE_KIND_COLORS, PRINCIPLE_KIND_LABELS } from './knowledge-labels';

export const RECORD_TYPE_LABELS: Readonly<Record<InterviewRecordType, string>> = {
  [InterviewRecordType.Rule]: PRINCIPLE_KIND_LABELS[InterviewRecordType.Rule],
  [InterviewRecordType.Preference]: PRINCIPLE_KIND_LABELS[InterviewRecordType.Preference],
  [InterviewRecordType.Decision]: 'Decision',
};

export const RECORD_TYPE_COLORS: Readonly<Record<InterviewRecordType, MantineColor>> = {
  [InterviewRecordType.Rule]: PRINCIPLE_KIND_COLORS[InterviewRecordType.Rule],
  [InterviewRecordType.Preference]: PRINCIPLE_KIND_COLORS[InterviewRecordType.Preference],
  [InterviewRecordType.Decision]: 'teal',
};

/** Over a piece of what an interview was made from. */
export const BASIS_LABELS: Readonly<Record<BasisKind, string>> = {
  [BasisKind.Asked]: 'An Agent Asked',
  [BasisKind.Said]: 'You Settled',
  [BasisKind.Chosen]: 'An Agent Chose',
  [BasisKind.Code]: 'In the Code',
  [BasisKind.Docs]: 'In a Document',
  [BasisKind.Busy]: 'Where the Work Is',
  [BasisKind.Usual]: 'What Most Projects Settle',
};

const BASIS_COUNTS: Readonly<Record<BasisKind, readonly [string, string]>> = {
  [BasisKind.Asked]: ['question from an agent', 'questions from agents'],
  [BasisKind.Said]: ['thing you settled', 'things you settled'],
  [BasisKind.Chosen]: ['choice an agent made', 'choices agents made'],
  [BasisKind.Code]: ['count in the code', 'counts in the code'],
  [BasisKind.Docs]: ['document', 'documents'],
  [BasisKind.Busy]: ['busy part', 'busy parts'],
  [BasisKind.Usual]: ['thing most projects settle', 'things most projects settle'],
};

/** "2 questions from agents, 1 count in the code". */
export function basisText(basis: readonly InterviewEvidence[]): string {
  return Object.values(BasisKind)
    .flatMap((kind) => {
      const count = basis.filter((e) => e.kind === kind).length;
      const [one, many] = BASIS_COUNTS[kind];
      return count === 0 ? [] : [`${String(count)} ${count === 1 ? one : many}`];
    })
    .join(', ');
}
