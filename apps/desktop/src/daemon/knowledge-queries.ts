import {
  AppliesDto,
  DecisionItem,
  KnowledgeDryRunDto,
  KnowledgeItemKind,
  KnowledgeListDto,
  KnowledgeReachDto,
  KnowledgeState,
  isSearch,
  PrincipleItem,
  ProjectPartsDto,
  ProposalDto,
  ProvenanceDto,
  RepoPathsDto,
  SortDirection,
  TagRecordsDto,
  TagSuggestionsDto,
  type AppliesQuery,
  type DecisionEdit,
  type DecisionId,
  type DecisionWrite,
  type KnowledgeItemDto,
  type KnowledgeListShelf,
  type KnowledgeScope,
  type KnowledgeSort,
  type PrincipleEdit,
  type PrincipleId,
  type PrincipleKind,
  type PrincipleWrite,
  type ProjectId,
  type ProposalId,
  type ProposalVerdictAccept,
  type ProposalVerdictReject,
  type RepoPath,
  type RepoPathsQuery,
  type TagRecords,
  type TagSuggestionAsk,
} from '@10db/contracts';
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import { z } from 'zod';
import { readJson } from './client';
import { useDaemon } from './provider';
import { queryKeys } from './queries';

/** What the Knowledge view asks the list route for; `kind` is the tab. */
export interface KnowledgeFilter {
  readonly projectId: ProjectId;
  /** Only the records that name this part, hold it or are in it; null is any. */
  readonly part: string | null;
  /** Only the records of no part. */
  readonly everywhere: boolean;
  /** Only the records at this scope; null is any. */
  readonly scope: KnowledgeScope | null;
  readonly q: string;
  readonly shelf: KnowledgeListShelf;
}

/** Which page of a list, in what order, and for principles which kinds; no kind is every kind. */
export interface KnowledgePageRequest {
  readonly page: number;
  readonly pageSize: number;
  /** null leaves the order to the daemon: the best match first with a search, else the newest. */
  readonly sort: { readonly by: KnowledgeSort; readonly dir: SortDirection } | null;
  readonly kinds: readonly PrincipleKind[];
}

/** Query keys; `decision`, `principle` and `proposal` events invalidate by their first element. */
export const knowledgeKeys = {
  all: ['knowledge'],
  list: (kind: KnowledgeItemKind, f: KnowledgeFilter, page: KnowledgePageRequest) =>
    ['knowledge', kind, f, page] as const,
  parts: (projectId: ProjectId) => ['knowledge', 'parts', projectId] as const,
  paths: (projectId: ProjectId, query: RepoPathsQuery) =>
    ['knowledge', 'paths', projectId, query] as const,
  applies: (projectId: ProjectId, query: AppliesQuery | null) =>
    ['knowledge', 'applies', projectId, query] as const,
  reach: ['knowledge', 'reach'],
  proposals: (projectId: ProjectId) => ['proposals', projectId] as const,
  provenance: (id: DecisionId | PrincipleId) => ['provenance', id] as const,
  /** Apart from `knowledge`: an answer costs a question, so a changed record never asks it again. */
  tagSuggestions: (projectId: ProjectId, ask: TagSuggestionAsk | null) =>
    ['tag-suggestions', projectId, ask] as const,
} as const;

/**
 * The list route's answer, and whether it answered a search. While a changed filter or page loads, the
 * previous answer stands in, so what a list shows (its rows, its empty state) follows the answer, not the
 * new filter.
 */
export type KnowledgeAnswer = KnowledgeListDto & { readonly searched: boolean };

function useKnowledge(kind: KnowledgeItemKind, f: KnowledgeFilter, page: KnowledgePageRequest) {
  const { client } = useDaemon();
  const q = f.q.trim();
  return useQuery({
    queryKey: knowledgeKeys.list(kind, f, page),
    // A new search, scope, shelf, sort or page is a new key; the last answer stays up (and keeps its
    // scroll) until the new one lands. Another project's rows never stand in: the view starts afresh on
    // a switch.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2].projectId === f.projectId ? previous : undefined,
    queryFn: async (): Promise<KnowledgeAnswer> => ({
      ...(await readJson(
        await client.projects[':projectId'].knowledge.$get({
          param: { projectId: f.projectId },
          query: {
            kind:
              kind === KnowledgeItemKind.Principle && page.kinds.length > 0
                ? [...page.kinds]
                : kind,
            shelf: f.shelf,
            page: String(page.page),
            pageSize: String(page.pageSize),
            // The route's type asks for a direction always; it applies only beside a sort.
            dir: page.sort?.dir ?? SortDirection.Asc,
            ...(page.sort ? { sort: page.sort.by } : {}),
            scope: f.scope === null ? [] : [f.scope],
            area: [],
            part: f.part === null ? [] : [f.part],
            ...(f.everywhere ? { everywhere: 'true' } : {}),
            ...(q ? { q } : {}),
          },
        }),
        KnowledgeListDto,
      )),
      searched: isSearch(f.q),
    }),
  });
}

export const useKnowledgePrinciples = (f: KnowledgeFilter, page: KnowledgePageRequest) =>
  useKnowledge(KnowledgeItemKind.Principle, f, page);
export const useKnowledgeDecisions = (f: KnowledgeFilter, page: KnowledgePageRequest) =>
  useKnowledge(KnowledgeItemKind.Decision, f, page);

/** How often each principle of every project reached the last days' runs, by project. */
export function useKnowledgeReach() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: knowledgeKeys.reach,
    queryFn: async () => readJson(await client.knowledge.reach.$get(), KnowledgeReachDto),
  });
}

/** The parts of the project's repository, and the parts each current record names. */
export function useProjectParts(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: knowledgeKeys.parts(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].parts.$get({ param: { projectId } }),
        ProjectPartsDto,
      ),
  });
}

/**
 * What each of `folders` holds that the tree has no part for; one still being read is left out. The same answer is the
 * same map: Mantine's `Tree` starts over on new data, which draws again, so a map made anew each time never settles.
 */
export function useFolderPaths(
  projectId: ProjectId,
  folders: readonly string[],
): ReadonlyMap<string, RepoPathsDto> {
  const { client } = useDaemon();
  const read = useQueries({
    combine: (answers) =>
      answers.flatMap(({ data }, i) => {
        const folder = folders[i];
        return data === undefined || folder === undefined ? [] : [{ folder, data }];
      }),
    queries: folders.map((within) => ({
      queryKey: knowledgeKeys.paths(projectId, { within }),
      queryFn: async () =>
        readJson(
          await client.projects[':projectId'].paths.$get({
            param: { projectId },
            query: { within },
          }),
          RepoPathsDto,
        ),
    })),
  });
  return useMemo(() => new Map(read.map(({ folder, data }) => [folder, data])), [read]);
}

/** Fewer letters than this are in most paths, so they find nothing worth reading. */
const FIND_FROM_LETTERS = 2;
const NOTHING_FOUND: readonly RepoPath[] = [];

/** The folders and files whose path holds `q`; the last ones stay up while the next are read. */
export function useFoundPaths(projectId: ProjectId, q: string): readonly RepoPath[] {
  const { client } = useDaemon();
  const asks = q.length >= FIND_FROM_LETTERS;
  const { data } = useQuery({
    queryKey: knowledgeKeys.paths(projectId, { q }),
    enabled: asks,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].paths.$get({ param: { projectId }, query: { q } }),
        RepoPathsDto,
      ),
  });
  return asks && data !== undefined ? data.paths : NOTHING_FOUND;
}

/** What applies to a folder or file, or to a task at a step; null asks nothing. */
export function useApplies(projectId: ProjectId, query: AppliesQuery | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: knowledgeKeys.applies(projectId, query),
    enabled: query !== null,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      if (query === null) return null;
      return readJson(
        await client.projects[':projectId'].applies.$get({ param: { projectId }, query }),
        AppliesDto,
      );
    },
  });
}

/** How long an answer waits for the builder to come back to it. */
const SUGGESTIONS_KEPT_MS = 30 * 60_000;

function useTagSuggestions(projectId: ProjectId, ask: TagSuggestionAsk | null, stops: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: knowledgeKeys.tagSuggestions(projectId, ask),
    enabled: ask !== null,
    staleTime: Infinity,
    gcTime: SUGGESTIONS_KEPT_MS,
    retry: false,
    queryFn: async (context) => {
      if (ask === null) return null;
      return readJson(
        await client.projects[':projectId']['tag-suggestions'].$post(
          { param: { projectId }, json: ask },
          // Reading the signal is what stops the question once nothing shows it.
          stops ? { init: { signal: context.signal } } : {},
        ),
        TagSuggestionsDto,
      );
    },
  });
}

/** Tags for a record still being written, from what it says; empty words ask nothing. */
export const useDraftTags = (projectId: ProjectId, text: string) =>
  useTagSuggestions(projectId, text.trim() === '' ? null : { text, ofProject: true }, true);

/** A question about stored records of a kind: those nobody has said the place of, or those of areas that are gone. */
export type RecordsAsk = Exclude<TagSuggestionAsk, { readonly text: string }>;

/**
 * Tags for the records asked about. A question goes on when the dialog that asked closes, and its answer waits there.
 * `forget` drops it, so that the next one asks about the records left.
 */
export function useRecordTags(projectId: ProjectId, ask: RecordsAsk) {
  const queryClient = useQueryClient();
  const { data, error, isFetching, refetch } = useTagSuggestions(projectId, ask, false);
  return {
    data: data ?? undefined,
    error,
    isFetching,
    refetch,
    forget: () => {
      queryClient.removeQueries({ queryKey: knowledgeKeys.tagSuggestions(projectId, ask) });
    },
  };
}

const Proposals = z.array(ProposalDto);

/** The project's pending proposals; the Proposals tab and its count share this query. */
export function useProposals(projectId: ProjectId, enabled = true) {
  const { client } = useDaemon();
  return useQuery({
    enabled,
    queryKey: knowledgeKeys.proposals(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].proposals.$get({
          param: { projectId },
          query: { status: 'pending' },
        }),
        Proposals,
      ),
  });
}

/** A record by its id, as a link knows it before anything has loaded. */
export interface RecordRef {
  readonly kind: KnowledgeItemKind;
  readonly id: DecisionId | PrincipleId;
}

/** The record whose provenance is open. `label` names it for the drawer. */
export interface TracedRecord extends RecordRef {
  readonly label: string;
}

/**
 * Where a record came from and what has happened to it. A retire, a withdrawal or a replacement changes
 * it, so the record's events refetch it.
 */
export function useProvenance(record: RecordRef | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: record ? knowledgeKeys.provenance(record.id) : ['provenance', 'none'],
    enabled: record !== null,
    queryFn: async () => {
      if (record === null) return null;
      const res =
        record.kind === KnowledgeItemKind.Decision
          ? await client.decisions[':id'].provenance.$get({ param: { id: record.id } })
          : await client.principles[':id'].provenance.$get({ param: { id: record.id } });
      return readJson(res, ProvenanceDto);
    },
  });
}

/** The most versions one chain is followed through; a chain is a handful, so this only ends a loop. */
const MAX_CHAIN = 100;

/** The newest version of a record, in its own words, and what state it is in. */
export interface NewestVersion {
  readonly id: DecisionId | PrincipleId;
  readonly kind: KnowledgeItemKind;
  readonly label: string;
  readonly state: KnowledgeState;
}

/**
 * Follows a superseded record to the newest version of its chain, the only one that can be withdrawn.
 * Each step reads the provenance of the next version, which also says in words what the version after it is.
 */
export function useNewestVersion(record: TracedRecord) {
  const { client } = useDaemon();
  const read = async (kind: KnowledgeItemKind, id: DecisionId | PrincipleId) =>
    readJson(
      kind === KnowledgeItemKind.Decision
        ? await client.decisions[':id'].provenance.$get({ param: { id } })
        : await client.principles[':id'].provenance.$get({ param: { id } }),
      ProvenanceDto,
    );
  return useQuery({
    queryKey: ['provenance', 'newest', record.id],
    queryFn: async (): Promise<NewestVersion> => {
      let at = await read(record.kind, record.id);
      let newest: NewestVersion = { ...record, state: at.state };
      for (let step = 0; step < MAX_CHAIN; step += 1) {
        if (at.state !== KnowledgeState.Superseded || at.supersededBy === null) break;
        const next = await read(record.kind, at.supersededBy);
        newest = {
          id: at.supersededBy,
          kind: record.kind,
          label: at.supersededByText ?? record.label,
          state: next.state,
        };
        at = next;
      }
      return newest;
    },
  });
}

/** Stands in for the builder's reason in a dry run, which the route needs and writes nowhere. */
const PREVIEW_REASON = 'preview';

/**
 * Asks the daemon what withdrawing a record would do, by a dry run that writes nothing: `restores` is
 * the older version that would become current again, or null when there is none. Read fresh each time
 * the dialog opens, since the chain may have changed. A refusal is left to the real withdrawal to say.
 */
export function useWithdrawPreview(record: RecordRef) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['knowledge', 'withdraw-preview', record.id],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const json = { reason: PREVIEW_REASON, dryRun: true } as const;
      const res =
        record.kind === KnowledgeItemKind.Decision
          ? await client.decisions[':id'].withdraw.$post({ param: { id: record.id }, json })
          : await client.principles[':id'].withdraw.$post({ param: { id: record.id }, json });
      return readJson(res, KnowledgeDryRunDto);
    },
  });
}

/** Every knowledge write can change all three lists and its provenance, and a verdict closes an inbox card. */
function useKnowledgeWrite<V, R>(mutationFn: (variables: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all(
        [knowledgeKeys.all, ['proposals'], ['provenance'], queryKeys.inbox].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}

export function useRecordDecision(projectId: ProjectId) {
  const { client } = useDaemon();
  return useKnowledgeWrite(async (input: DecisionWrite) =>
    readJson(
      await client.projects[':projectId'].decisions.$post({ param: { projectId }, json: input }),
      DecisionItem,
    ),
  );
}

/** Says what several records apply to, in place: no version is replaced. */
export function useTagRecords(projectId: ProjectId) {
  const { client } = useDaemon();
  return useKnowledgeWrite(async (input: TagRecords) =>
    readJson(
      await client.projects[':projectId'].tags.$patch({ param: { projectId }, json: input }),
      TagRecordsDto,
    ),
  );
}

/** Edit on a decision: a successor linked to it by the route, which moves the old one to History. */
export function useSupersedeDecision() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, input }: { readonly id: DecisionId; readonly input: DecisionEdit }) =>
      readJson(
        await client.decisions[':id'].supersede.$post({ param: { id }, json: input }),
        DecisionItem,
      ),
  );
}

export function useWithdrawDecision() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, reason }: { readonly id: DecisionId; readonly reason: string }) =>
      readJson(
        await client.decisions[':id'].withdraw.$post({ param: { id }, json: { reason } }),
        DecisionItem,
      ),
  );
}

/**
 * What saving a new principle, or accepting a proposal, would replace: the current principle with the same
 * topic key at the same scope, by a dry run that writes nothing; null when it replaces nothing. A refusal
 * is left to the real write to say.
 */
export function usePrincipleReplacePreview() {
  const { client } = useDaemon();
  return {
    create: async (projectId: ProjectId, input: PrincipleWrite): Promise<KnowledgeItemDto | null> =>
      readJson(
        await client.projects[':projectId'].principles.$post({
          param: { projectId },
          json: { ...input, dryRun: true },
        }),
        KnowledgeDryRunDto,
      ).then((answer) => answer.replaces),
    accept: async (
      id: ProposalId,
      input: ProposalVerdictAccept,
    ): Promise<KnowledgeItemDto | null> =>
      readJson(
        await client.proposals[':id'].accept.$post({
          param: { id },
          json: { ...input, dryRun: true },
        }),
        KnowledgeDryRunDto,
      ).then((answer) => answer.replaces),
  };
}

export function useCreatePrinciple(projectId: ProjectId) {
  const { client } = useDaemon();
  return useKnowledgeWrite(async (input: PrincipleWrite) =>
    readJson(
      await client.projects[':projectId'].principles.$post({ param: { projectId }, json: input }),
      PrincipleItem,
    ),
  );
}

/** Edit on a principle: a successor linked to it by the route, with its key unless the body changes it. */
export function useSupersedePrinciple() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, input }: { readonly id: PrincipleId; readonly input: PrincipleEdit }) =>
      readJson(
        await client.principles[':id'].supersede.$post({ param: { id }, json: input }),
        PrincipleItem,
      ),
  );
}

export function useRetirePrinciple() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, reason }: { readonly id: PrincipleId; readonly reason: string }) =>
      readJson(
        await client.principles[':id'].retire.$post({ param: { id }, json: { reason } }),
        PrincipleItem,
      ),
  );
}

export function useWithdrawPrinciple() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, reason }: { readonly id: PrincipleId; readonly reason: string }) =>
      readJson(
        await client.principles[':id'].withdraw.$post({ param: { id }, json: { reason } }),
        PrincipleItem,
      ),
  );
}

export function useAcceptProposal() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, input }: { readonly id: ProposalId; readonly input: ProposalVerdictAccept }) =>
      readJson(
        await client.proposals[':id'].accept.$post({ param: { id }, json: input }),
        ProposalDto,
      ),
  );
}

export function useRejectProposal() {
  const { client } = useDaemon();
  return useKnowledgeWrite(
    async ({ id, input }: { readonly id: ProposalId; readonly input: ProposalVerdictReject }) =>
      readJson(
        await client.proposals[':id'].reject.$post({ param: { id }, json: input }),
        ProposalDto,
      ),
  );
}
