import { DecisionItem, KNOWLEDGE_PAGE_SIZE, KnowledgeListDto, mintId } from '@10db/contracts';

const AT = '2026-10-13T12:00:00.000Z';

/** Schema-valid knowledge DTOs for UI tests; each is parsed, so a contract change breaks the fixture first. */
export function decisionItem(overrides: Partial<DecisionItem> = {}): DecisionItem {
  return DecisionItem.parse({
    kind: 'decision',
    id: mintId('Decision'),
    projectId: mintId('Project'),
    scope: 'project',
    area: null,
    question: 'Which queue library?',
    choice: 'BullMQ',
    rationale: 'Redis is already deployed',
    decidedBy: 'me',
    supersedesId: null,
    supersededById: null,
    state: 'current',
    sourceId: mintId('Source'),
    withdrawnAt: null,
    withdrawnBy: null,
    withdrawnReason: null,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });
}

/** The list answer for `GET /projects/:id/knowledge`: one page holding `items`. */
export function knowledgeList(items: KnowledgeListDto['items'] = []): KnowledgeListDto {
  return KnowledgeListDto.parse({
    items,
    total: items.length,
    page: 1,
    pageSize: KNOWLEDGE_PAGE_SIZE,
    search: { available: true, message: null },
  });
}
