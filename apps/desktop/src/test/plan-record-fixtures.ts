import {
  mintId,
  PlanDocumentRevisionDto,
  PlanRecordDto,
  PlanRecordPage,
  PlanRecordList,
  type ProjectId,
  type ShapeAttachmentId,
  type ShapeId,
} from '@10db/contracts';
import { http, HttpResponse } from 'msw';
import { z } from 'zod';
import { daemonUrl } from './daemon';

// A Plan's record for UI tests: a plan document with two revisions and a spec. Each is parsed, so a
// contract change breaks the fixture first.

const AT = '2026-11-12T08:00:00.000Z';

export const RECORD_SHAPE_ID: ShapeId = mintId('Shape');
const RECORD_PROJECT_ID: ProjectId = mintId('Project');
const P1_DOCUMENT_ID: ShapeAttachmentId = mintId('ShapeAttachment');
const S1_DOCUMENT_ID: ShapeAttachmentId = mintId('ShapeAttachment');

const P1_REVISION_1 = '# Remote host plan\n## Task 1: Pair a device\nPair it first.\n';
const P1_REVISION_2 = [
  '# Remote host plan',
  '## Starting point',
  'Main at 818d3644.',
  '### What holds',
  'The runner packs once.',
  '## Task 12: Revoke a device',
  'Revoke it over the tailnet.',
  '',
].join('\n');

function planRecordDto(): PlanRecordDto {
  return PlanRecordDto.parse({
    shapeId: RECORD_SHAPE_ID,
    projectId: RECORD_PROJECT_ID,
    title: 'Remote host',
    importedAt: AT,
    origin: { kind: 'claude_code', session: 'ses-abc', model: 'claude-opus-5-5', at: AT },
    documents: [
      {
        id: P1_DOCUMENT_ID,
        key: 'p1',
        kind: 'plan',
        title: 'P1: pairing',
        effortKey: null,
        revisions: [
          {
            number: 1,
            bundleNumber: 1,
            sha256: 'a'.repeat(64),
            note: 'first draft',
            author: 'opus',
            authoredAt: '2026-11-10T08:00:00.000Z',
            createdAt: AT,
            sections: [],
          },
          {
            number: 2,
            bundleNumber: 2,
            sha256: 'b'.repeat(64),
            note: 'after review',
            author: 'opus',
            authoredAt: '2026-11-12T08:00:00.000Z',
            createdAt: AT,
            sections: [],
          },
        ],
      },
      {
        id: S1_DOCUMENT_ID,
        key: 's1',
        kind: 'spec',
        title: 'Remote host spec',
        effortKey: 'g1',
        revisions: [
          {
            number: 1,
            bundleNumber: 1,
            sha256: 'c'.repeat(64),
            note: '',
            author: '',
            authoredAt: AT,
            createdAt: AT,
            sections: [],
          },
        ],
      },
    ],
    counts: { decisions: 2, evidence: 2, reviews: 1, questions: 1, tasks: 1 },
  });
}

/** The bodies by `documentId#number`. */
const REVISION_BODIES: Readonly<Record<string, string>> = {
  [`${P1_DOCUMENT_ID}#1`]: P1_REVISION_1,
  [`${P1_DOCUMENT_ID}#2`]: P1_REVISION_2,
  [`${S1_DOCUMENT_ID}#1`]: '# Spec\n',
};

/** The record's routes over MSW: the record, its revisions, and each list, empty. */
export function planRecordHandlers() {
  const record = planRecordDto();
  return [
    http.get(daemonUrl('/shapes/:shapeId/record'), () => HttpResponse.json(record)),
    http.get(
      daemonUrl('/shapes/:shapeId/documents/:documentId/revisions/:number'),
      ({ params }) => {
        const documentId = String(params['documentId']);
        const number = Number(params['number']);
        const doc = record.documents.find((d) => d.id === documentId);
        const body = REVISION_BODIES[`${documentId}#${String(number)}`];
        if (doc === undefined || body === undefined)
          return HttpResponse.json({ error: 'not_found', message: 'no revision' }, { status: 404 });
        return HttpResponse.json(
          PlanDocumentRevisionDto.parse({
            documentId,
            key: doc.key,
            number,
            title: doc.title,
            body,
          }),
        );
      },
    ),
    http.get(daemonUrl('/shapes/:shapeId/record/:list'), ({ params }) => {
      const list = z.enum(PlanRecordList).parse(params['list']);
      return HttpResponse.json(
        PlanRecordPage.parse({
          list,
          rows: [],
          total: 0,
          page: 1,
          pageSize: 25,
          ...(list === 'reviews' ? { groups: [] } : {}),
        }),
      );
    }),
  ];
}
