import { z } from 'zod';
import { AreaName } from './entities';
import {
  ChatId,
  DecisionId,
  InboxItemId,
  PrincipleId,
  ProjectId,
  ProposalId,
  SessionId,
  ShapeId,
  SourceId,
  WorkstreamId,
} from './ids';
import { KnowledgeTags, PartPath } from './knowledge-tags';
import {
  KnowledgeScope,
  KnowledgeState,
  PrincipleKind,
  PrincipleStatus,
  ProposalKind,
  ProposalStatus,
  SourceKind,
} from './states';

const Timestamp = z.iso.datetime();

export const TOPIC_KEY_MAX = 80;

/** The fixed key a principle supersedes by (spec §4): lowercase words joined by `.` or `-`. */
export const TopicKey = z
  .string()
  .max(TOPIC_KEY_MAX)
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, 'lowercase words joined by . or -');
export type TopicKey = z.infer<typeof TopicKey>;

/** FNV-1a over the text's UTF-16 code units: a short stable tag, not a security hash. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').slice(0, 6);
}

/**
 * A topic key made from free text, whole words up to the limit; the builder can change it before
 * confirming. Text with no Latin letters or digits gets `untitled-` and a hash of the text. Text that
 * also has letters or digits of another script keeps its Latin words and ends with that hash, so two
 * statements that differ only in their non-Latin words never share a key and the second never silently
 * supersedes the first. Text in the Latin script alone keeps just its words.
 */
export function topicKeyFrom(text: string): TopicKey {
  const hash = shortHash(text.trim());
  const hasOtherScript = /[^\P{L}\p{Script=Latin}]|[^\P{Nd}0-9]/u.test(text);
  const tag = hasOtherScript ? `-${hash}` : '';
  const limit = TOPIC_KEY_MAX - tag.length;
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  let key = '';
  for (const word of words) {
    const next = key === '' ? word : `${key}-${word}`;
    if (next.length > limit) {
      if (key === '') key = word.slice(0, limit);
      break;
    }
    key = next;
  }
  return TopicKey.parse(key === '' ? `untitled-${hash}` : `${key}${tag}`);
}

/** Who a record applies to: the builder in every project, one project, or one area of a project. */
export const KnowledgeTarget = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal(KnowledgeScope.You) }),
  z.object({ scope: z.literal(KnowledgeScope.Project), projectId: ProjectId }),
  z.object({ scope: z.literal(KnowledgeScope.Area), projectId: ProjectId, area: AreaName }),
]);
export type KnowledgeTarget = z.infer<typeof KnowledgeTarget>;

export interface TargetColumns {
  readonly scope: KnowledgeScope;
  readonly projectId: ProjectId | null;
  readonly area: string | null;
}

/** The stored columns for a target. A `you` record has no project, so it applies in every project. */
export function targetColumns(target: KnowledgeTarget): TargetColumns {
  switch (target.scope) {
    case KnowledgeScope.You:
      return { scope: target.scope, projectId: null, area: null };
    case KnowledgeScope.Project:
      return { scope: target.scope, projectId: target.projectId, area: null };
    case KnowledgeScope.Area:
      return { scope: target.scope, projectId: target.projectId, area: target.area };
  }
}

export const DecisionInput = z.object({
  target: KnowledgeTarget,
  question: z.string().trim().min(1).max(2000),
  choice: z.string().trim().min(1).max(2000),
  rationale: z.string().trim().min(1).max(4000),
  /** The answered card this decision comes from; its provenance then points at the card. */
  fromInboxId: InboxItemId.optional(),
});
export type DecisionInput = z.infer<typeof DecisionInput>;

export const DecisionState = z.enum([
  KnowledgeState.Current,
  KnowledgeState.Superseded,
  KnowledgeState.Withdrawn,
]);
export type DecisionState = z.infer<typeof DecisionState>;

export const DecisionDto = z.object({
  id: DecisionId,
  projectId: ProjectId.nullable(),
  scope: z.enum(KnowledgeScope),
  area: z.string().nullable(),
  tags: KnowledgeTags,
  question: z.string(),
  choice: z.string(),
  rationale: z.string(),
  decidedBy: z.string(),
  supersedesId: DecisionId.nullable(),
  supersededById: DecisionId.nullable(),
  state: DecisionState,
  sourceId: SourceId,
  withdrawnAt: Timestamp.nullable(),
  /** Who withdrew it; null until it is withdrawn. */
  withdrawnBy: z.string().nullable(),
  withdrawnReason: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type DecisionDto = z.infer<typeof DecisionDto>;

export const PrincipleStatement = z.string().trim().min(1).max(500);

const Quote = z.string().max(2000);
const Rationale = z.string().trim().min(1).max(2000);

/** What an agent, or 10db's answer detector, proposes; the builder picks the final scope. */
export const PrincipleDraft = z
  .object({
    statement: PrincipleStatement.describe('One rule, phrased as an instruction.'),
    kind: z
      .enum(PrincipleKind)
      .default(PrincipleKind.Heuristic)
      .describe('policy = must, heuristic = prefer, belief = context.'),
    topicKey: TopicKey.optional().describe(
      'A short stable key such as testing.no-sleeps; a later principle with the same key and scope replaces this one.',
    ),
    scope: z.enum(KnowledgeScope).default(KnowledgeScope.Project),
    area: AreaName.optional(),
    parts: z
      .array(PartPath)
      .max(10)
      .default([])
      .describe(
        'Folders or files of the repository it applies to, each with everything under it. Only with scope "project".',
      ),
    quote: Quote.optional().describe('The words this principle comes from, quoted exactly.'),
    rationale: Rationale.optional().describe('Why the rule holds, in a sentence.'),
  })
  .refine((d) => (d.scope === KnowledgeScope.Area) === (d.area !== undefined), {
    error: 'area is required for scope "area" and only allowed there',
    path: ['area'],
  })
  .refine((d) => d.scope === KnowledgeScope.Project || d.parts.length === 0, {
    error: 'parts: only a principle with scope "project" names folders or files of it',
    path: ['parts'],
  });
export type PrincipleDraft = z.output<typeof PrincipleDraft>;

/** A principle the builder writes directly; it is confirmed at once. */
export const PrincipleInput = z.object({
  target: KnowledgeTarget,
  statement: PrincipleStatement,
  kind: z.enum(PrincipleKind),
  topicKey: TopicKey,
  quote: Quote.optional(),
  rationale: Rationale.optional(),
});
export type PrincipleInput = z.infer<typeof PrincipleInput>;

export const PrincipleDto = z.object({
  id: PrincipleId,
  projectId: ProjectId.nullable(),
  scope: z.enum(KnowledgeScope),
  area: z.string().nullable(),
  tags: KnowledgeTags,
  statement: z.string(),
  /** Why the rule holds; the Knowledge view shows it beside the statement. */
  rationale: z.string().nullable(),
  kind: z.enum(PrincipleKind),
  topicKey: z.string(),
  status: z.enum(PrincipleStatus),
  state: z.enum(KnowledgeState),
  supersedesId: PrincipleId.nullable(),
  supersededById: PrincipleId.nullable(),
  sourceId: SourceId,
  sourceQuote: z.string().nullable(),
  speaker: z.string().nullable(),
  confirmedBy: z.string().nullable(),
  confirmedAt: Timestamp.nullable(),
  retiredAt: Timestamp.nullable(),
  /** Who retired it; null until it is retired. */
  retiredBy: z.string().nullable(),
  retiredReason: z.string().nullable(),
  withdrawnAt: Timestamp.nullable(),
  /** Who withdrew it; null until it is withdrawn. */
  withdrawnBy: z.string().nullable(),
  withdrawnReason: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type PrincipleDto = z.infer<typeof PrincipleDto>;

/** Retiring or withdrawing a record needs a reason (spec §9: a withdrawn tombstone, never a silent delete). */
export const ReasonInput = z.object({ reason: z.string().trim().min(1).max(2000) });
export type ReasonInput = z.infer<typeof ReasonInput>;

export const ProposalDto = z.object({
  id: ProposalId,
  projectId: ProjectId,
  kind: z.enum(ProposalKind),
  title: z.string(),
  body: z.string(),
  status: z.enum(ProposalStatus),
  rationale: z.string().nullable(),
  /** The proposed principle, for a principle proposal. */
  principle: PrincipleDto.nullable(),
  sourceId: SourceId,
  createdAt: Timestamp,
  updatedAt: Timestamp,
});
export type ProposalDto = z.infer<typeof ProposalDto>;

/** Accepting a proposal; for a principle, any field given replaces the draft's before it is confirmed. */
export const ProposalAccept = z.object({
  target: KnowledgeTarget.optional(),
  statement: PrincipleStatement.optional(),
  kind: z.enum(PrincipleKind).optional(),
  topicKey: TopicKey.optional(),
  tags: KnowledgeTags.optional(),
  note: z.string().max(4000).optional(),
});
export type ProposalAccept = z.infer<typeof ProposalAccept>;

export const ProposalReject = z.object({ note: z.string().max(4000).optional() });
export type ProposalReject = z.infer<typeof ProposalReject>;

/** The source a confirmation, a retire or a withdrawal named: the tool, its session and the words. */
const ActionSource = z.object({
  via: z.string(),
  sessionId: z.string().nullable(),
  cwd: z.string().nullable(),
  quote: z.string().nullable(),
  recordedAt: Timestamp,
});

const Actor = z.object({
  at: Timestamp,
  by: z.string().nullable(),
  reason: z.string().nullable(),
  source: ActionSource.nullable(),
});

/** Where a record came from, resolved from its `sources` row (spec §9 provenance). */

export const ProvenanceDto = z.object({
  /** The record this answers for. */
  id: z.union([DecisionId, PrincipleId]),
  kind: z.enum(['decision', 'principle']),
  /** The record in words: a principle's statement, or a decision's question and choice. */
  text: z.string(),
  /** The record whole, for the view that opens it: one of the two, by `kind`. */
  decision: DecisionDto.nullable(),
  principle: PrincipleDto.nullable(),
  state: z.enum(KnowledgeState),
  sourceKind: z.enum(SourceKind),
  /** The `sources` row's own JSON, as stored. */
  sourceRef: z.record(z.string(), z.json()),
  /** For a source written through the builder API: the tool, its session and its working directory. */
  origin: z
    .object({
      via: z.string(),
      sessionId: z.string().nullable(),
      cwd: z.string().nullable(),
    })
    .nullable(),
  recordedAt: Timestamp,
  by: z.string(),
  /** The record this one replaced, and the one that replaced it. */
  supersedes: z.union([DecisionId, PrincipleId]).nullable(),
  supersededBy: z.union([DecisionId, PrincipleId]).nullable(),
  /** Those two records in words: a principle's statement, or a decision's question and choice. */
  supersedesText: z.string().nullable(),
  supersededByText: z.string().nullable(),
  retired: Actor.nullable(),
  withdrawn: Actor.nullable(),
  inbox: z
    .object({
      id: InboxItemId,
      title: z.string(),
      choice: z.string().nullable(),
      note: z.string().nullable(),
    })
    .nullable(),
  /**
   * The 10db session that wrote the record. A session runs a workstream or a Shape conversation, exactly
   * one: a lane session has `workstreamId` and `taskTitle`, a Shape session has `shapeId` and `shapeTitle`.
   */
  session: z
    .object({
      id: SessionId,
      workstreamId: WorkstreamId.nullable(),
      shapeId: ShapeId.nullable(),
      chatId: ChatId.nullable(),
      taskTitle: z.string().nullable(),
      shapeTitle: z.string().nullable(),
    })
    .nullable(),
  /**
   * The Plan conversation a record was converted from: its source's `shapeId`, with the conversation's
   * title. Null when the source names none, or names one that no longer exists. Not a session: the
   * builder's conversion writes the record, so `session` stays null.
   */
  conversation: z
    .object({ id: ShapeId, chatId: ChatId.nullable(), title: z.string().nullable() })
    .nullable(),
  quote: z.string().nullable(),
  speaker: z.string().nullable(),
  confirmedBy: z.string().nullable(),
  confirmedAt: Timestamp.nullable(),
  confirmedSource: ActionSource.nullable(),
});
export type ProvenanceDto = z.infer<typeof ProvenanceDto>;

export const ProposalQuery = z.object({
  projectId: ProjectId,
  status: z.enum(ProposalStatus).default(ProposalStatus.Pending),
});
export type ProposalQuery = z.output<typeof ProposalQuery>;

/** The detail key of a "review this principle?" card. */
export const PRINCIPLE_REVIEW_DETAIL = 'principleReview';
