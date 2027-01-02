import {
  InvalidError,
  KNOWLEDGE_REACH_DAYS,
  KnowledgeItemKind,
  KnowledgeScope,
  KnowledgeState,
  NO_TAGS,
  ProposalKind,
  LOST_PAGE,
  type DecisionItem,
  type KnowledgeDryRunDto,
  type KnowledgeItemDto,
  type KnowledgeSearchState,
  type PrincipleItem,
  type ProposalDto,
  type ProposalId,
  type ProjectDto,
  type ProjectId,
  type TagSuggestionAsk,
  type TagSuggestionsDto,
  DecisionId,
  PrincipleId,
  TAG_PAGE,
} from '@10db/contracts';
import {
  BUILDER_HANDLE,
  getDecisionDto,
  getPrinciple,
  getProject,
  getProposalDto,
  listDecisions,
  listKinds,
  listPrinciples,
  listProposals,
  lostIds,
  principleReach,
  suggestionsKept,
  tagRecords,
  untaggedIds,
  type WriteContext,
} from '@10db/db';
import type { ApiServices } from '../api';
import type { StateStore } from '../events';
import { partTree, pathsNamed, pathsWithin } from '../folders';
import type { Git } from '../git';
import {
  acceptProposal,
  actionSourceFor,
  closeProposalCard,
  createPrinciple,
  decisionItem,
  decisionProvenance,
  draftOf,
  knowledgeList,
  principleItem,
  principleProvenance,
  recordDecision,
  rejectProposal,
  resolveTarget,
  retirePrincipleRecord,
  supersedeDecisionRecord,
  supersedePrincipleRecord,
  taggedRecords,
  whatApplies,
  withdrawDecisionRecord,
  withdrawPrincipleRecord,
} from '../knowledge';
import type { TagChoices, TagSuggester } from '../tag-suggestions';

/** How many of the latest commits say how busy a part is. */
const RECENT_CHANGES = 200;

const DAY_MS = 86_400_000;

/** Sure suggestions stop arriving ticked once the builder changed or left out more than 1 in 5 of the last ones. */
const TRUSTED_SHARE = 0.8;
const TRUSTED_OVER_SAVES = 5;
/** Fewer than this many say nothing yet. */
const TRUST_NEEDS = 10;

/** The builder-facing knowledge routes' side of the services (docs/knowledge-api.md). */
export type KnowledgeApiServices = Pick<
  ApiServices,
  | 'listKnowledge'
  | 'knowledgeReach'
  | 'projectParts'
  | 'repoPaths'
  | 'knowledgeApplying'
  | 'suggestTags'
  | 'tagRecords'
  | 'recordDecision'
  | 'supersedeDecision'
  | 'withdrawDecision'
  | 'decisionProvenance'
  | 'createPrinciple'
  | 'supersedePrinciple'
  | 'retirePrinciple'
  | 'withdrawPrinciple'
  | 'principleProvenance'
  | 'listProposals'
  | 'acceptProposal'
  | 'rejectProposal'
>;

/** Thrown inside a write to roll it back once a dry run has seen its result. */
class RolledBack extends Error {
  override readonly name = 'RolledBack';
}

export const SEARCH_UNAVAILABLE =
  'Search is unavailable: 10db could not repair a knowledge search index at start. Lists still work; daemon.log has the error.';

export function createKnowledgeServices(deps: {
  readonly state: StateStore;
  /** False when a search index could not be rebuilt at start. */
  readonly searchAvailable: boolean;
  readonly git: Pick<Git, 'survey'>;
  readonly suggestTags: TagSuggester;
}): KnowledgeApiServices {
  const { state } = deps;
  const db = state.db;
  const search: KnowledgeSearchState = deps.searchAvailable
    ? { available: true, message: null }
    : { available: false, message: SEARCH_UNAVAILABLE };

  /**
   * Runs the real write and rolls it back, so a dry run meets every check the write does (the same
   * 409, the same 400) and writes nothing.
   */
  function rolledBack<T>(write: (ctx: WriteContext) => T): T {
    const seen: T[] = [];
    try {
      state.write((ctx) => {
        seen.push(write(ctx));
        throw new RolledBack('dry run');
      });
    } catch (error) {
      if (!(error instanceof RolledBack)) throw error;
    }
    const [result] = seen;
    if (result === undefined) throw new Error('a dry run wrote nothing to read');
    return result;
  }

  /**
   * What a write of one record would do. `replaces` is read after the rollback, as the record is now;
   * `restores` is read inside the write, since only there is the record current again.
   */
  function dryRun<T extends KnowledgeItemDto>(
    write: (ctx: WriteContext) => T,
    replaced: (item: T) => KnowledgeItemDto | null,
    restored: (ctx: WriteContext, item: T) => KnowledgeItemDto | null = () => null,
  ): KnowledgeDryRunDto {
    const { written, restores } = rolledBack((ctx) => {
      const item = write(ctx);
      return { written: item, restores: restored(ctx, item) };
    });
    return { dryRun: true, wouldWrite: draftOf(written), replaces: replaced(written), restores };
  }

  const decisionReplaced = (item: Pick<DecisionItem, 'supersedesId'>) =>
    item.supersedesId === null ? null : decisionItem(getDecisionDto(db, item.supersedesId));
  const principleReplaced = (item: Pick<PrincipleItem, 'supersedesId'>) =>
    item.supersedesId === null ? null : principleItem(getPrinciple(db, item.supersedesId));

  function decisionRestored(ctx: WriteContext, item: DecisionItem): DecisionItem | null {
    if (item.supersedesId === null) return null;
    const predecessor = getDecisionDto(ctx.tx, item.supersedesId);
    return predecessor.state === KnowledgeState.Current ? decisionItem(predecessor) : null;
  }
  function principleRestored(ctx: WriteContext, item: PrincipleItem): PrincipleItem | null {
    if (item.supersedesId === null) return null;
    const predecessor = getPrinciple(ctx.tx, item.supersedesId);
    return predecessor.state === KnowledgeState.Current ? principleItem(predecessor) : null;
  }

  function principleProposal(ctx: WriteContext, id: ProposalId) {
    const proposal = getProposalDto(ctx.tx, id);
    if (proposal.kind !== ProposalKind.Principle || proposal.principle === null)
      throw new InvalidError(
        'proposal: only a principle proposal is decided here; answer other proposals in the Inbox',
      );
    return { proposal, principle: proposal.principle };
  }

  /** The records a question is about, with the words it reads; the draft being written has no record. */
  function asked(
    projectId: ProjectId,
    ask: TagSuggestionAsk,
  ): {
    readonly record: KnowledgeItemDto | null;
    readonly text: string;
    readonly ofProject: boolean;
  }[] {
    if ('text' in ask) return [{ record: null, ...ask }];
    const lost = 'lost' in ask;
    const kind = lost ? ask.lost : ask.untagged;
    const ids = (lost ? lostIds : untaggedIds)(db, projectId, kind).slice(
      0,
      lost ? LOST_PAGE : TAG_PAGE,
    );
    const records =
      kind === KnowledgeItemKind.Decision
        ? listDecisions(db, { projectId, ids: ids.map((id) => DecisionId.parse(id)) }).map(
            decisionItem,
          )
        : listPrinciples(db, { projectId, ids: ids.map((id) => PrincipleId.parse(id)) }).map(
            principleItem,
          );
    return records.map((record) => {
      const words =
        record.kind === KnowledgeItemKind.Decision
          ? `${record.question} ${record.choice}. ${record.rationale}`
          : `${record.statement} ${record.rationale ?? ''}`;
      // A lost record is the project's own, so it can be given its parts, though its scope still says area.
      return lost
        ? {
            record,
            text: `${words} (It was filed under an area named "${record.area ?? ''}", which is gone.)`,
            ofProject: true,
          }
        : { record, text: words, ofProject: record.scope === KnowledgeScope.Project };
    });
  }

  /**
   * Suggestions for lost records, asked in pages at once. A record keeps the kinds and stages it has, and one the
   * answers have nothing for, its question having failed or passed it over, is listed unsure with those alone.
   */
  async function lostSuggestions(
    projectId: ProjectId,
    records: ReturnType<typeof asked>,
    choices: TagChoices,
    signal: AbortSignal | undefined,
  ): Promise<TagSuggestionsDto> {
    const pages = Array.from({ length: Math.ceil(records.length / TAG_PAGE) }, (_, i) =>
      records.slice(i * TAG_PAGE, (i + 1) * TAG_PAGE),
    );
    const answers = await Promise.all(
      pages.map(async (page) => ({
        page,
        found: await deps.suggestTags(projectId, page, choices, signal),
      })),
    );
    let unavailable: string | null = null;
    const suggestions = answers.flatMap(({ page, found }) => {
      if (typeof found === 'string') unavailable = found;
      return page.map(({ record }, i) => {
        const said = typeof found === 'string' ? undefined : found.get(i);
        const own = record?.tags ?? NO_TAGS;
        const suggested = said?.tags ?? NO_TAGS;
        const { kinds, stages } = own.kinds.length + own.stages.length > 0 ? own : suggested;
        return {
          record,
          tags: { parts: suggested.parts, kinds, stages },
          sure: said?.sure ?? false,
        };
      });
    });
    return { suggestions, tickSure: sureEnough(projectId), unavailable };
  }

  /** The parts the repository has now; none when git can't read it. */
  async function partsNow(project: ProjectDto, signal: AbortSignal | undefined) {
    const survey = await deps.git.survey(project.repoPath, 0, signal);
    return 'refused' in survey ? [] : partTree(survey.files, [], project.areas);
  }

  /** Whether the builder has kept enough of the sure suggestions lately for them to arrive ticked. */
  function sureEnough(projectId: ProjectId): boolean {
    const { sure, kept } = suggestionsKept(db, projectId, TRUSTED_OVER_SAVES);
    return sure < TRUST_NEEDS || kept / sure >= TRUSTED_SHARE;
  }

  return {
    listKnowledge: (projectId, query) => knowledgeList(db, projectId, query, search),

    knowledgeReach: () => ({
      days: KNOWLEDGE_REACH_DAYS,
      principles: principleReach(
        db,
        new Date(Date.now() - KNOWLEDGE_REACH_DAYS * DAY_MS).toISOString(),
      ),
    }),

    async projectParts(projectId, signal) {
      const project = getProject(db, projectId);
      const survey = await deps.git.survey(project.repoPath, RECENT_CHANGES, signal);
      // A repository git won't read has no tree, and its records still count and still open.
      const read = 'refused' in survey ? null : survey;
      const { files, commits } = read ?? { files: [], commits: [] };
      const records = taggedRecords(db, projectId);
      const named = [...new Set(records.flatMap((r) => r.tags.parts))];
      const parts = partTree(files, commits, project.areas, named);
      const known = new Set(parts.map((p) => p.path));
      return {
        parts,
        recentChanges: commits.length,
        records,
        gone: read === null ? [] : named.filter((path) => !known.has(path)).sort(),
      };
    },

    async repoPaths(projectId, query, signal) {
      const project = getProject(db, projectId);
      const survey = await deps.git.survey(project.repoPath, 0, signal);
      if ('refused' in survey) return { paths: [], more: 0 };
      if ('q' in query) return pathsNamed(survey.files, query.q);
      const named = taggedRecords(db, projectId).flatMap((r) => r.tags.parts);
      const parts = partTree(survey.files, [], project.areas, [...new Set(named)]);
      return pathsWithin(survey.files, parts, query.within);
    },

    async knowledgeApplying(projectId, query, signal) {
      const project = getProject(db, projectId);
      const survey = 'path' in query ? await deps.git.survey(project.repoPath, 0, signal) : null;
      const files = survey === null || 'refused' in survey ? null : survey.files;
      return whatApplies(db, project, query, files);
    },

    async suggestTags(projectId, ask, signal) {
      const project = getProject(db, projectId);
      const records = asked(projectId, ask);
      const choices = { parts: await partsNow(project, signal), kinds: listKinds(db) };
      if ('lost' in ask) return lostSuggestions(projectId, records, choices, signal);
      const found = await deps.suggestTags(projectId, records, choices, signal);
      if (typeof found === 'string')
        return { suggestions: [], tickSure: false, unavailable: found };
      return {
        // A record the answer passed over is still shown, as one to look at.
        suggestions: records.map(({ record }, i) => ({
          record,
          ...(found.get(i) ?? { tags: NO_TAGS, sure: false }),
        })),
        tickSure: sureEnough(projectId),
        unavailable: null,
      };
    },
    tagRecords(projectId, body) {
      getProject(db, projectId);
      const write = (ctx: WriteContext) => tagRecords(ctx, projectId, body);
      return body.dryRun === true
        ? { dryRun: true, wouldTag: rolledBack(write) }
        : { tagged: state.write(write) };
    },

    recordDecision(projectId, { dryRun: dry, ...body }, by) {
      return dry === true
        ? dryRun<DecisionItem>((ctx) => recordDecision(ctx, projectId, body, by), decisionReplaced)
        : state.write((ctx) => recordDecision(ctx, projectId, body, by));
    },
    supersedeDecision(id, { dryRun: dry, ...body }, by) {
      return dry === true
        ? dryRun<DecisionItem>(
            (ctx) => supersedeDecisionRecord(ctx, id, body, by),
            decisionReplaced,
          )
        : state.write((ctx) => supersedeDecisionRecord(ctx, id, body, by));
    },
    withdrawDecision(id, { dryRun: dry, reason, source }, by) {
      const write = (ctx: WriteContext) => withdrawDecisionRecord(ctx, id, reason, source, by);
      return dry === true
        ? dryRun<DecisionItem>(write, () => decisionItem(getDecisionDto(db, id)), decisionRestored)
        : state.write(write);
    },
    decisionProvenance: (id) => decisionProvenance(db, id),

    createPrinciple(projectId, { dryRun: dry, ...body }, by) {
      return dry === true
        ? dryRun<PrincipleItem>(
            (ctx) => createPrinciple(ctx, projectId, body, by),
            principleReplaced,
          )
        : state.write((ctx) => createPrinciple(ctx, projectId, body, by));
    },
    supersedePrinciple(id, { dryRun: dry, ...body }, by) {
      return dry === true
        ? dryRun<PrincipleItem>(
            (ctx) => supersedePrincipleRecord(ctx, id, body, by),
            principleReplaced,
          )
        : state.write((ctx) => supersedePrincipleRecord(ctx, id, body, by));
    },
    retirePrinciple(id, { dryRun: dry, reason, source }, by) {
      const write = (ctx: WriteContext) => retirePrincipleRecord(ctx, id, reason, source, by);
      return dry === true
        ? dryRun<PrincipleItem>(write, () => principleItem(getPrinciple(db, id)))
        : state.write(write);
    },
    withdrawPrinciple(id, { dryRun: dry, reason, source }, by) {
      const write = (ctx: WriteContext) => withdrawPrincipleRecord(ctx, id, reason, source, by);
      return dry === true
        ? dryRun<PrincipleItem>(write, () => principleItem(getPrinciple(db, id)), principleRestored)
        : state.write(write);
    },
    principleProvenance: (id) => principleProvenance(db, id),

    listProposals(projectId, query) {
      getProject(db, projectId);
      return listProposals(db, { projectId, status: query.status }).filter(
        (p) => p.kind === ProposalKind.Principle,
      );
    },
    acceptProposal(id, { dryRun: dry, scope, area, note, source, ...edits }) {
      const accept = (ctx: WriteContext): ProposalDto => {
        const { proposal, principle } = principleProposal(ctx, id);
        const target = resolveTarget({ scope, area }, proposal.projectId, principle);
        const accepted = acceptProposal(
          ctx,
          id,
          { target, ...edits, ...(note === undefined ? {} : { note }) },
          BUILDER_HANDLE,
          actionSourceFor(ctx, source),
        );
        closeProposalCard(ctx, accepted, note);
        return accepted;
      };
      if (dry !== true) return state.write(accept);
      // The principle the proposal would become, as a record, for the same dry-run answer.
      return dryRun<PrincipleItem>((ctx) => {
        const proposal = accept(ctx);
        if (proposal.principle === null) throw new InvalidError('proposal: it has no principle');
        return principleItem(proposal.principle);
      }, principleReplaced);
    },
    rejectProposal: (id, { note, source }) =>
      state.write((ctx) => {
        principleProposal(ctx, id);
        const rejected = rejectProposal(ctx, id, note ?? null, BUILDER_HANDLE, {
          sourceId: actionSourceFor(ctx, source),
        });
        closeProposalCard(ctx, rejected, note);
        return rejected;
      }),
  };
}
