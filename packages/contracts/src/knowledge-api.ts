import { z } from 'zod';
import { AreaName, cutWhole } from './entities';
import { DecisionId, PrincipleId, ProjectId } from './ids';
import {
  DecisionDto,
  PrincipleDto,
  PrincipleStatement,
  ReasonInput,
  TopicKey,
  DecisionInput,
} from './knowledge';
import { SearchMatch } from './knowledge-search';
import { KnowledgeTags, PartPath } from './knowledge-tags';
import { KnowledgeScope, KnowledgeState, PrincipleKind, ProposalStatus } from './states';

// The builder-facing knowledge routes (docs/knowledge-api.md): one list of a project's decisions and
// principles together, writes that name a place instead of a target object, dry runs and a source.

/** Where a write came from when it did not come from 10db's own screens, stored as a builder source. */
export const KnowledgeSource = z.strictObject({
  via: z.string().trim().min(1).max(60).describe('The tool that wrote it, such as claude_code.'),
  sessionId: z.string().trim().min(1).max(200).optional().describe("The tool's own session id."),
  cwd: z.string().trim().min(1).max(1000).optional(),
  quote: z.string().trim().min(1).max(2000).optional().describe("The builder's own words."),
});
export type KnowledgeSource = z.infer<typeof KnowledgeSource>;

export const KnowledgeItemKind = { Decision: 'decision', Principle: 'principle' } as const;
export type KnowledgeItemKind = (typeof KnowledgeItemKind)[keyof typeof KnowledgeItemKind];

/** A decision in the combined list: its `DecisionDto` and `kind: "decision"`. */
export const DecisionItem = DecisionDto.extend({ kind: z.literal(KnowledgeItemKind.Decision) });
export type DecisionItem = z.infer<typeof DecisionItem>;

/** A principle in the combined list: its `PrincipleDto` with `kind: "principle"`; its own kind is `principleKind`. */
export const PrincipleItem = PrincipleDto.omit({ kind: true }).extend({
  kind: z.literal(KnowledgeItemKind.Principle),
  principleKind: z.enum(PrincipleKind),
});
export type PrincipleItem = z.infer<typeof PrincipleItem>;

export const KnowledgeItemDto = z.discriminatedUnion('kind', [DecisionItem, PrincipleItem]);
export type KnowledgeItemDto = z.infer<typeof KnowledgeItemDto>;

/** What a dry run says would be written: the item without the id and source it would be given. */
export const KnowledgeDraftDto = z.discriminatedUnion('kind', [
  DecisionItem.omit({ id: true, sourceId: true }),
  PrincipleItem.omit({ id: true, sourceId: true }),
]);
export type KnowledgeDraftDto = z.infer<typeof KnowledgeDraftDto>;

export const KnowledgeDryRunDto = z.object({
  dryRun: z.literal(true),
  wouldWrite: KnowledgeDraftDto,
  /** The record the write would stop being current, as it is now; null when there is none. */
  replaces: KnowledgeItemDto.nullable(),
  /** The record a withdrawal would make current again, as it would then be; null when there is none. */
  restores: KnowledgeItemDto.nullable(),
});
export type KnowledgeDryRunDto = z.infer<typeof KnowledgeDryRunDto>;

export const KnowledgeSearchState = z.object({
  /** False when a search index could not be repaired at start; a list with `q` is then empty. */
  available: z.boolean(),
  message: z.string().nullable(),
});
export type KnowledgeSearchState = z.infer<typeof KnowledgeSearchState>;

/** The largest page the list answers, and the one it answers when none is asked for. */
export const KNOWLEDGE_PAGE_SIZE_MAX = 100;
export const KNOWLEDGE_PAGE_SIZE = 25;

/** One page of the list, and how many records match in all. */
export const KnowledgeListDto = z.object({
  items: z.array(KnowledgeItemDto),
  /** How many records match the filters, on every page together. */
  total: z.number().int().nonnegative(),
  /** The page answered: the one asked for, or the last one when that was past the end. */
  page: z.number().int().positive(),
  pageSize: z.number().int().positive().max(KNOWLEDGE_PAGE_SIZE_MAX),
  search: KnowledgeSearchState,
});
export type KnowledgeListDto = z.infer<typeof KnowledgeListDto>;

/** `kind` filters the list: a kind of item, or a kind of principle (which leaves out decisions). */
export const KnowledgeListKind = z.enum([
  KnowledgeItemKind.Decision,
  KnowledgeItemKind.Principle,
  ...Object.values(PrincipleKind),
]);
export type KnowledgeListKind = z.infer<typeof KnowledgeListKind>;

/**
 * Which records the list holds by their state: the current ones, the past ones (superseded, retired
 * or withdrawn, never proposed), or all of them, proposed ones included.
 */
export const KnowledgeListShelf = { Current: 'current', Past: 'past', All: 'all' } as const;
export type KnowledgeListShelf = (typeof KnowledgeListShelf)[keyof typeof KnowledgeListShelf];

/** The states of a record that no longer applies: the Past shelf. */
export const PAST_KNOWLEDGE_STATES: readonly KnowledgeState[] = [
  KnowledgeState.Superseded,
  KnowledgeState.Retired,
  KnowledgeState.Withdrawn,
];

/** How strongly a principle binds, strongest first: the order a sort by kind follows. */
export const PRINCIPLE_KIND_ORDER: readonly PrincipleKind[] = [
  PrincipleKind.Policy,
  PrincipleKind.Heuristic,
  PrincipleKind.Belief,
];

/**
 * What the list can be sorted by. `kind` follows `PRINCIPLE_KIND_ORDER` with decisions after beliefs;
 * `scope` goes builder-wide, project, then area by name; `state` goes by the state's name.
 */
export const KnowledgeSort = {
  CreatedAt: 'createdAt',
  Kind: 'kind',
  Scope: 'scope',
  State: 'state',
} as const;
export type KnowledgeSort = (typeof KnowledgeSort)[keyof typeof KnowledgeSort];

export const SortDirection = { Asc: 'asc', Desc: 'desc' } as const;
export type SortDirection = (typeof SortDirection)[keyof typeof SortDirection];

/** The most `q` may hold, in UTF-16 code units (what zod's `max` counts), not characters. */
export const KNOWLEDGE_SEARCH_MAX_LENGTH = 200;

/**
 * `text` cut to at most KNOWLEDGE_SEARCH_MAX_LENGTH code units, never in the middle of a surrogate
 * pair. A text input's `maxlength` may count graphemes (WebKit), so 150 emoji pass it yet exceed the
 * limit; clamp what the input reports as well.
 */
export function clampKnowledgeSearch(text: string): string {
  return cutWhole(text, KNOWLEDGE_SEARCH_MAX_LENGTH);
}

/** A query parameter that may repeat: one value or several, read as a list without duplicates. */
function repeatable<V extends string>(item: z.ZodType<V>) {
  return z
    .union([item, z.array(item)])
    .optional()
    .transform((v): V[] => (v === undefined ? [] : [...new Set(typeof v === 'string' ? [v] : v)]));
}

/**
 * The query string of `GET /projects/:projectId/knowledge`. `kind`, `scope` and `area` may repeat, and
 * the list holds what any of them names: a `scope` of `you` or `project` names that scope's records, an
 * `area` the records scoped to that area, and `scope=area` with no `area` every area's. No `scope` and
 * no `area` is any scope. With no `sort`, a search answers the best match first and a list without
 * one the newest first; a `sort` applies with a search too, ties going to the newest.
 */
export const KnowledgeListQuery = z.strictObject({
  q: z.string().trim().max(KNOWLEDGE_SEARCH_MAX_LENGTH).optional(),
  match: z.enum(SearchMatch).optional(),
  kind: repeatable(KnowledgeListKind),
  scope: repeatable(z.enum(KnowledgeScope)),
  area: repeatable(AreaName),
  /** Records tagged at, under or above any of these parts, and the area records whose files relate to them. */
  part: repeatable(PartPath),
  /** Only the records of no part, by their tags or their area, which reach work anywhere in the project. */
  everywhere: z.literal('true').optional(),
  shelf: z.enum(KnowledgeListShelf).default(KnowledgeListShelf.Current),
  sort: z.enum(KnowledgeSort).optional(),
  dir: z.enum(SortDirection).default(SortDirection.Asc),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(KNOWLEDGE_PAGE_SIZE_MAX)
    .default(KNOWLEDGE_PAGE_SIZE),
});
export type KnowledgeListQuery = z.output<typeof KnowledgeListQuery>;

const Scope = z.enum(KnowledgeScope);
const Tags = KnowledgeTags.describe(
  'What it applies to inside its scope. Left out: everything, or on an edit what it had. `parts` need scope project.',
);
const DryRun = z.boolean().optional().describe('Write nothing; answer what would be written.');

/** `POST /projects/:projectId/decisions`: a decision the builder records. */
export const DecisionWrite = z.strictObject({
  scope: Scope.optional().describe('you, project or area. Default: project.'),
  area: AreaName.optional().describe('The area, for scope "area".'),
  tags: Tags.optional(),
  question: DecisionInput.shape.question,
  choice: DecisionInput.shape.choice,
  rationale: DecisionInput.shape.rationale,
  source: KnowledgeSource.optional(),
  dryRun: DryRun,
});
export type DecisionWrite = z.infer<typeof DecisionWrite>;

const changes = (o: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.some((k) => o[k] !== undefined);

const DECISION_FIELDS = ['scope', 'area', 'tags', 'question', 'choice', 'rationale'] as const;

/** `POST /decisions/:id/supersede`: the fields to change; the rest are kept from the decision replaced. */
export const DecisionEdit = z
  .strictObject({
    projectId: ProjectId.optional().describe('Needed only to move a "you" record into a project.'),
    scope: Scope.optional(),
    area: AreaName.optional(),
    tags: Tags.optional(),
    question: DecisionInput.shape.question.optional(),
    choice: DecisionInput.shape.choice.optional(),
    rationale: DecisionInput.shape.rationale.optional(),
    source: KnowledgeSource.optional(),
    dryRun: DryRun,
  })
  .refine((o) => changes(o, DECISION_FIELDS), {
    error: `name at least one field to change: ${DECISION_FIELDS.join(', ')}`,
  });
export type DecisionEdit = z.infer<typeof DecisionEdit>;

/** `POST /projects/:projectId/principles`: a principle the builder states; confirmed at once. */
export const PrincipleWrite = z.strictObject({
  scope: Scope.optional().describe('you, project or area. Default: project.'),
  area: AreaName.optional(),
  tags: Tags.optional(),
  statement: PrincipleStatement,
  kind: z.enum(PrincipleKind).optional().describe('Default: heuristic.'),
  topicKey: TopicKey.optional().describe('Default: made from the statement.'),
  rationale: z.string().trim().min(1).max(2000).optional(),
  quote: z.string().max(2000).optional(),
  source: KnowledgeSource.optional(),
  dryRun: DryRun,
});
export type PrincipleWrite = z.infer<typeof PrincipleWrite>;

const PRINCIPLE_FIELDS = [
  'scope',
  'area',
  'tags',
  'statement',
  'kind',
  'topicKey',
  'rationale',
] as const;

/** `POST /principles/:id/supersede`: the fields to change; the rest are kept from the principle replaced. */
export const PrincipleEdit = z
  .strictObject({
    projectId: ProjectId.optional().describe('Needed only to move a "you" record into a project.'),
    scope: Scope.optional(),
    area: AreaName.optional(),
    tags: Tags.optional(),
    statement: PrincipleStatement.optional(),
    kind: z.enum(PrincipleKind).optional(),
    topicKey: TopicKey.optional(),
    rationale: z.string().trim().min(1).max(2000).optional(),
    quote: z.string().max(2000).optional(),
    source: KnowledgeSource.optional(),
    dryRun: DryRun,
  })
  .refine((o) => changes(o, PRINCIPLE_FIELDS), {
    error: `name at least one field to change: ${PRINCIPLE_FIELDS.join(', ')}`,
  });
export type PrincipleEdit = z.infer<typeof PrincipleEdit>;

/** `POST …/retire` and `POST …/withdraw`: a reason, and the source and dry run every write takes. */
export const KnowledgeReason = z.strictObject({
  ...ReasonInput.shape,
  source: KnowledgeSource.optional(),
  dryRun: DryRun,
});
export type KnowledgeReason = z.infer<typeof KnowledgeReason>;

/** `POST /proposals/:id/accept`: any field given replaces the proposed principle's before it is confirmed. */
export const ProposalVerdictAccept = z.strictObject({
  scope: Scope.optional().describe("Default: the proposal's own."),
  area: AreaName.optional(),
  tags: Tags.optional(),
  statement: PrincipleStatement.optional(),
  kind: z.enum(PrincipleKind).optional(),
  topicKey: TopicKey.optional(),
  note: z.string().max(4000).optional(),
  source: KnowledgeSource.optional(),
  dryRun: DryRun,
});
export type ProposalVerdictAccept = z.infer<typeof ProposalVerdictAccept>;

export const ProposalVerdictReject = z.strictObject({
  note: z.string().max(4000).optional(),
  source: KnowledgeSource.optional(),
});
export type ProposalVerdictReject = z.infer<typeof ProposalVerdictReject>;

/** The query string of `GET /projects/:projectId/proposals`. */
export const ProposalListQuery = z.strictObject({
  status: z.enum(ProposalStatus).default(ProposalStatus.Pending),
});
export type ProposalListQuery = z.output<typeof ProposalListQuery>;

/** The most records one question about tags asks of, and the most one save tags. */
export const TAG_PAGE = 40;

/** The most lost records one ask lists and one save files, asked about in questions of `TAG_PAGE`. */
export const LOST_PAGE = 80;

/**
 * `POST /projects/:projectId/tag-suggestions`: what to suggest tags for. The words of one record still being written,
 * the newest current records of a kind that nobody has said the place of, or those of a kind whose area is gone.
 */
export const TagSuggestionAsk = z.union([
  z.strictObject({
    text: z.string().trim().min(1).max(8000),
    /** Whether it is the project's own, so that it can name the project's parts. */
    ofProject: z.boolean(),
  }),
  z.strictObject({ untagged: z.enum(KnowledgeItemKind) }),
  z.strictObject({ lost: z.enum(KnowledgeItemKind) }),
]);
export type TagSuggestionAsk = z.infer<typeof TagSuggestionAsk>;

export const TagSuggestion = z.object({
  /** The record it is for; null for one still being written. */
  record: KnowledgeItemDto.nullable(),
  /** No tags at all says it applies everywhere. */
  tags: KnowledgeTags,
  /** Whether the record's own words say it; false when the model was guessing. */
  sure: z.boolean(),
});
export type TagSuggestion = z.infer<typeof TagSuggestion>;

export const TagSuggestionsDto = z.object({
  suggestions: z.array(TagSuggestion),
  /** Whether the sure ones may arrive ticked: false while the builder changes too many of them. */
  tickSure: z.boolean(),
  /** Why there are none, in words; null when the question was answered. */
  unavailable: z.string().nullable(),
});
export type TagSuggestionsDto = z.infer<typeof TagSuggestionsDto>;

/** `PATCH /projects/:projectId/tags`: what several records apply to, changed in place. */
export const TagRecords = z.strictObject({
  records: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal(KnowledgeItemKind.Decision),
          id: DecisionId,
          tags: KnowledgeTags,
        }),
        z.strictObject({
          kind: z.literal(KnowledgeItemKind.Principle),
          id: PrincipleId,
          tags: KnowledgeTags,
        }),
      ]),
    )
    .min(1)
    .max(LOST_PAGE),
  /** How many sure suggestions the builder was shown, and how many of those they saved as they were. */
  suggested: z
    .strictObject({ sure: z.int().nonnegative(), kept: z.int().nonnegative() })
    .default({ sure: 0, kept: 0 }),
  dryRun: DryRun,
});
export type TagRecords = z.infer<typeof TagRecords>;

/** How many of them were tagged: one that was replaced or withdrawn meanwhile is passed over. */
export const TagRecordsDto = z.object({ tagged: z.int().nonnegative() });
export type TagRecordsDto = z.infer<typeof TagRecordsDto>;

/** What a dry run of it says: how many would be tagged now. */
export const TagRecordsDryRunDto = z.object({
  dryRun: z.literal(true),
  wouldTag: z.int().nonnegative(),
});
export type TagRecordsDryRunDto = z.infer<typeof TagRecordsDryRunDto>;

/** How many days of runs `GET /knowledge/reach` counts. */
export const KNOWLEDGE_REACH_DAYS = 30;

/** One project's share of a principle's reach: how many runs were briefed since it was recorded, and how many got it. */
export const PrincipleReach = z.object({
  projectId: ProjectId,
  runs: z.int().nonnegative(),
  reached: z.int().nonnegative(),
});
export type PrincipleReach = z.infer<typeof PrincipleReach>;

/**
 * `GET /knowledge/reach`: for each current principle that targets every project (scope `you`), how many of the last
 * days' runs had it in a briefing. A project with no run since the principle was recorded is left out.
 */
export const KnowledgeReachDto = z.object({
  days: z.int().positive(),
  principles: z.array(z.object({ id: PrincipleId, projects: z.array(PrincipleReach) })),
});
export type KnowledgeReachDto = z.infer<typeof KnowledgeReachDto>;
