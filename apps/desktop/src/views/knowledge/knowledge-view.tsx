import {
  KnowledgeItemKind,
  KnowledgeState,
  type PrincipleId,
  type ProjectViewDto,
  type TaggedRecord,
} from '@10db/contracts';
import { Anchor, Badge, Container, Stack, Text, VisuallyHidden } from '@mantine/core';
import { useDebouncedValue, useElementSize, useMergedRef } from '@mantine/hooks';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback, useState, type ReactNode } from 'react';
import {
  useProjectParts,
  useProposals,
  useProvenance,
  type KnowledgeFilter,
  type RecordRef,
  type TracedRecord,
} from '../../daemon/knowledge-queries';
import { PageTabs } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { ALL_PROJECTS_SCOPE } from '../../shell/all-projects-scope';
import { useSelectedProject } from '../../shell/selected-project';
import { AllProjectsKnowledge } from './all-projects-knowledge';
import { newApplies } from './applies-to-field';
import { DecisionList } from './decision-list';
import { KnowledgeBanner } from './knowledge-banner';
import {
  NO_FILTERS,
  SEARCH_DEBOUNCE_MS,
  type FilterState,
  type ListControls,
} from './knowledge-filters';
import { KnowledgeHeader } from './knowledge-header';
import { isPast, KnowledgeShelf, listShelf } from './knowledge-shelf';
import { PrincipleList } from './principle-list';
import { pendingPrinciples, ProposalList } from './proposal-list';
import {
  DecisionActions,
  NewDecisionButton,
  NewPrincipleButton,
  PrincipleActions,
  ProposalActions,
  provenanceActions,
} from './record-actions';
import { ProvenanceDrawer } from './provenance-drawer';
import {
  ALL_RECORDS,
  anyNamesPart,
  countAt,
  EVERYWHERE,
  partAt,
  partName,
} from './knowledge-places';
import { InterviewAbout, InterviewActions, InterviewList } from './interview-list';
import { InterviewPage } from './interview-page';
import { INTERVIEWS_TAB } from './interviews-tab';
import { LostRecords } from './lost-records';
import { PartsCard, PartsLoading, PartsPanel } from './parts-panel';
import { SuggestTagsButton } from './suggest-tags-dialog';
import { WhatApplies, type AskedTask } from './what-applies';
import { ContentWidth } from '../../shell/content-width';

/** The width at which the tree fits beside the list and leaves its words room; under it the list's filter holds the tree. */
const TREE_FROM_PX = 900;

const KnowledgeTab = {
  Principles: 'principles',
  Decisions: 'decisions',
  Applies: 'applies',
  Interviews: INTERVIEWS_TAB,
} as const;
type KnowledgeTab = (typeof KnowledgeTab)[keyof typeof KnowledgeTab];

/** The one kind of record a tab lists; What Applies Here answers with both, and Interviews lists none. */
const LISTED: Readonly<Record<KnowledgeTab, KnowledgeItemKind | null>> = {
  [KnowledgeTab.Principles]: KnowledgeItemKind.Principle,
  [KnowledgeTab.Decisions]: KnowledgeItemKind.Decision,
  [KnowledgeTab.Applies]: null,
  [KnowledgeTab.Interviews]: null,
};

/** The number of proposals waiting under Pending, after the Principles tab's label. */
function PendingCount({ pending }: { readonly pending: number }) {
  return (
    <Badge size="sm" circle>
      {/* The name computation drops a leading space inside VisuallyHidden, so the number is
          hidden from assistive tech and the hidden text carries the whole phrase. */}
      <span aria-hidden="true">{pending}</span>
      <VisuallyHidden>{`${String(pending)} pending`}</VisuallyHidden>
    </Badge>
  );
}

/**
 * One slim line above the lists while proposals wait on the builder. It stands on every shelf, so choosing
 * one moves nothing.
 */
function PendingBanner({
  pending,
  shelf,
  onShelf,
}: {
  readonly pending: number;
  readonly shelf: KnowledgeShelf;
  readonly onShelf: (next: KnowledgeShelf) => void;
}) {
  if (pending === 0) return null;
  const reviewing = shelf === KnowledgeShelf.Pending;
  return (
    <KnowledgeBanner
      action={reviewing ? 'Show Current' : 'Review'}
      onAction={() => {
        onShelf(reviewing ? KnowledgeShelf.Current : KnowledgeShelf.Pending);
      }}
    >
      {pending === 1
        ? '1 proposed principle waits for your verdict.'
        : `${String(pending)} proposed principles wait for your verdict.`}
    </KnowledgeBanner>
  );
}

/** At one part, how many records reach work there because they are for the whole project: its list leaves them out. */
function AlsoReaches({
  what,
  count,
  records,
  onPlace,
}: {
  readonly what: string;
  readonly count: number;
  readonly records: readonly TaggedRecord[];
  readonly onPlace: (place: string) => void;
}) {
  return (
    <Text size="xs" c="dimmed" style={{ pointerEvents: 'auto' }}>
      Work here also gets{' '}
      <Anchor
        component="button"
        size="xs"
        onClick={() => {
          onPlace(anyNamesPart(records) ? EVERYWHERE : ALL_RECORDS);
        }}
      >
        {count === 1 ? `1 ${what.replace(/s$/, '')}` : `${String(count)} ${what}`} for the whole
        project
      </Anchor>
      .
    </Text>
  );
}

/** An element's width, known before its first paint, which `useElementSize` alone learns a frame late. */
function useMountedWidth() {
  const { ref: sized, width } = useElementSize();
  const [atMount, setAtMount] = useState(0);
  const measure = useCallback((element: HTMLElement | null) => {
    if (element !== null) setAtMount(element.clientWidth);
  }, []);
  return { ref: useMergedRef(sized, measure), width: width === 0 ? atMount : width };
}

function ProjectKnowledge({
  project,
  linkedPrinciple,
  onInterviews,
}: {
  readonly project: ProjectViewDto;
  /** A principle a link opened this view on (a resolved Inbox card). */
  readonly linkedPrinciple: PrincipleId | null;
  /** Whether the address asks for the Interviews tab. */
  readonly onInterviews: boolean;
}) {
  const navigate = useNavigate();
  // State, not the prop: closing the drawer drops the id from the URL, and the shelf must stay.
  const [linked] = useState<RecordRef | null>(
    linkedPrinciple ? { kind: KnowledgeItemKind.Principle, id: linkedPrinciple } : null,
  );
  const [tab, setTab] = useState<KnowledgeTab>(
    onInterviews ? KnowledgeTab.Interviews : KnowledgeTab.Principles,
  );
  const [chosenShelf, setChosenShelf] = useState<KnowledgeShelf | null>(null);
  const [decisionShelf, setDecisionShelf] = useState<KnowledgeShelf>(KnowledgeShelf.Current);
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [filterOpened, setFilterOpened] = useState(false);
  // The task What Applies Here is asked about, which stands in for the place.
  const [askedTask, setAskedTask] = useState<AskedTask | null>(null);
  const { ref, width } = useMountedWidth();
  const [q] = useDebouncedValue(filters.q, SEARCH_DEBOUNCE_MS);
  const [traced, setTraced] = useState<TracedRecord | RecordRef | null>(linked);
  const pending = pendingPrinciples(useProposals(project.id).data ?? []).length;
  // A linked principle still waiting for a verdict sits under Pending, a decided one under Current or Past.
  const linkedState = useProvenance(linked).data?.state;
  const principleShelf =
    chosenShelf ??
    (linkedState === KnowledgeState.Proposed
      ? KnowledgeShelf.Pending
      : linkedState !== undefined && isPast(linkedState)
        ? KnowledgeShelf.Past
        : KnowledgeShelf.Current);
  const tree = useProjectParts(project.id);
  const listed = LISTED[tab];
  const what =
    listed === null
      ? 'records'
      : listed === KnowledgeItemKind.Principle
        ? 'principles'
        : 'decisions';
  const records = (tree.data?.records ?? []).filter((r) => listed === null || r.kind === listed);
  const part = partAt(filters.place);
  // A part that is gone is no place for a new record.
  const newAt = part === null || tree.data?.gone.includes(part) !== false ? null : part;
  const setPlace = (place: string): void => {
    setAskedTask(null);
    setFilters((held) => ({ ...held, place }));
  };
  const filterFor = (shelf: KnowledgeShelf): KnowledgeFilter => ({
    projectId: project.id,
    part,
    everywhere: filters.place === EVERYWHERE,
    scope: null,
    q,
    shelf: listShelf(shelf),
  });
  // No width at all is a test's document, which is wide; parts that can't be read leave the card to the list.
  const treeBeside = !tree.isError && (width === 0 || width >= TREE_FROM_PX);
  const forAll = countAt(EVERYWHERE, records);
  // Only what is current reaches work.
  const alsoFor = (shelf: KnowledgeShelf): ReactNode => {
    if (part === null || shelf !== KnowledgeShelf.Current) return null;
    const unsettled = newAt !== null && countAt(part, records) === 0;
    if (forAll === 0 && !unsettled) return null;
    return (
      <>
        {forAll === 0 ? null : (
          <AlsoReaches what={what} count={forAll} records={records} onPlace={setPlace} />
        )}
        {unsettled ? <InterviewAbout project={project} part={newAt} /> : null}
      </>
    );
  };
  const placing = {
    placeName:
      part !== null
        ? partName(part, tree.data?.parts ?? [])
        : filters.place === EVERYWHERE
          ? 'the whole project'
          : null,
    places: treeBeside || tree.data === undefined ? null : { project, tree: tree.data, records },
    filterOpened,
    onFilterOpened: setFilterOpened,
  };
  const principleControls: ListControls = {
    ...placing,
    also: alsoFor(principleShelf),
    shelves: [
      { shelf: KnowledgeShelf.Pending, count: pending },
      { shelf: KnowledgeShelf.Current, count: null },
      { shelf: KnowledgeShelf.Past, count: null },
    ],
    shelf: principleShelf,
    onShelf: setChosenShelf,
    filters,
    onFilters: setFilters,
  };
  const decisionControls: ListControls = {
    ...placing,
    also: alsoFor(decisionShelf),
    shelves: [
      { shelf: KnowledgeShelf.Current, count: null },
      { shelf: KnowledgeShelf.Past, count: null },
    ],
    shelf: decisionShelf,
    onShelf: setDecisionShelf,
    filters,
    onFilters: setFilters,
  };
  return (
    <>
      <KnowledgeHeader
        badge={<ScopeBadge name={project.name} />}
        {...(tab === KnowledgeTab.Interviews
          ? {
              description:
                '10db asks only what it can’t work out. Each answer becomes a principle or a decision, already placed.',
            }
          : {})}
        tabs={
          <PageTabs
            label="Knowledge"
            tabs={[
              {
                value: KnowledgeTab.Principles,
                label: 'Principles',
                ...(pending > 0 ? { rightSection: <PendingCount pending={pending} /> } : {}),
              },
              { value: KnowledgeTab.Decisions, label: 'Decisions' },
              { value: KnowledgeTab.Interviews, label: 'Interviews' },
              { value: KnowledgeTab.Applies, label: 'What Applies Here' },
            ]}
            value={tab}
            onChange={(next) => {
              setTab(next);
              // The address names this tab alone, and a reload opens what it names.
              void navigate({
                to: '/knowledge',
                search: next === KnowledgeTab.Interviews ? { tab: INTERVIEWS_TAB } : {},
                replace: true,
              });
            }}
          />
        }
        {...(tab === KnowledgeTab.Interviews
          ? { actions: <InterviewActions project={project} /> }
          : listed === null
            ? {}
            : {
                actions: (
                  <>
                    <SuggestTagsButton
                      key={listed}
                      project={project}
                      kind={listed}
                      what={what}
                      records={records}
                    />
                    {listed === KnowledgeItemKind.Principle ? (
                      <NewPrincipleButton project={project} start={newApplies(project, newAt)} />
                    ) : (
                      <NewDecisionButton project={project} start={newApplies(project, newAt)} />
                    )}
                  </>
                ),
              })}
      />
      <Stack gap="sm" ref={ref}>
        {tab === KnowledgeTab.Principles ? (
          <PendingBanner pending={pending} shelf={principleShelf} onShelf={setChosenShelf} />
        ) : null}
        {listed === null ? null : (
          <LostRecords key={listed} project={project} kind={listed} what={what} records={records} />
        )}
        {tab === KnowledgeTab.Interviews ? (
          <InterviewList project={project} />
        ) : (
          <PartsCard
            tree={
              !treeBeside ? null : tree.data === undefined ? (
                <PartsLoading />
              ) : (
                <PartsPanel
                  project={project}
                  tree={tree.data}
                  records={records}
                  what={what}
                  place={
                    tab === KnowledgeTab.Applies && askedTask !== null ? ALL_RECORDS : filters.place
                  }
                  onPlace={setPlace}
                />
              )
            }
          >
            {tab === KnowledgeTab.Applies ? (
              <WhatApplies
                project={project}
                tree={tree.data ?? null}
                place={filters.place}
                onPlace={setPlace}
                task={askedTask}
                onTask={setAskedTask}
                onTrace={setTraced}
                openId={traced?.id ?? null}
              />
            ) : tab === KnowledgeTab.Decisions ? (
              <DecisionList
                project={project}
                filter={filterFor(decisionShelf)}
                controls={decisionControls}
                onTrace={setTraced}
                openId={traced?.id ?? null}
                actions={(decision) => <DecisionActions project={project} decision={decision} />}
              />
            ) : principleShelf === KnowledgeShelf.Pending ? (
              <ProposalList
                project={project}
                filter={{ ...filters, q }}
                controls={principleControls}
                onTrace={setTraced}
                actions={(proposal) => <ProposalActions project={project} proposal={proposal} />}
              />
            ) : (
              <PrincipleList
                project={project}
                filter={filterFor(principleShelf)}
                controls={principleControls}
                onTrace={setTraced}
                openId={traced?.id ?? null}
                actions={(principle) => (
                  <PrincipleActions project={project} principle={principle} />
                )}
              />
            )}
          </PartsCard>
        )}
      </Stack>
      <ProvenanceDrawer
        project={project}
        record={traced}
        onTrace={setTraced}
        actions={provenanceActions(project)}
        onClose={() => {
          setTraced(null);
          // The id must not reopen the drawer, least of all in another project once the switcher moves.
          if (linkedPrinciple) void navigate({ to: '/knowledge', search: {}, replace: true });
        }}
      />
    </>
  );
}

/**
 * Knowledge: the decisions and principles recorded for the project chosen in the switcher, and the
 * proposals waiting on the builder; or, with `scope=all` in the address, those of every project. These are recorded decisions; 10db's own judgement settings are
 * Settings › Decisions.
 */
export function KnowledgeView() {
  const { project } = useSelectedProject();
  const { principle, scope, tab, interview } = useSearch({ from: '/knowledge' });
  if (project && interview !== undefined)
    return <InterviewPage key={interview} project={project} id={interview} />;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <Stack>
        {project && scope === ALL_PROJECTS_SCOPE ? (
          <AllProjectsKnowledge project={project} />
        ) : project ? (
          // Keyed by project so filters, tab and an open provenance never carry into another one.
          <ProjectKnowledge
            key={project.id}
            project={project}
            linkedPrinciple={principle ?? null}
            onInterviews={tab === INTERVIEWS_TAB}
          />
        ) : (
          <KnowledgeHeader />
        )}
      </Stack>
    </Container>
  );
}
