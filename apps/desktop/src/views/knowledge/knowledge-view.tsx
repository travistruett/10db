import {
  KnowledgeItemKind,
  KnowledgeState,
  type PrincipleId,
  type ProjectViewDto,
  type TaggedRecord,
} from '@10db/contracts';
import {
  Anchor,
  Badge,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  VisuallyHidden,
} from '@mantine/core';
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
import { PageIntro, PageTabs } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { useSelectedProject } from '../../shell/selected-project';
import { DecisionList } from './decision-list';
import { NO_FILTERS, type FilterState, type ListControls } from './knowledge-filters';
import { isPast, KnowledgeShelf, listShelf } from './knowledge-shelf';
import { PrincipleList } from './principle-list';
import { pendingPrinciples, ProposalList } from './proposal-list';
import {
  DecisionActions,
  NewDecisionButton,
  NewPrincipleButton,
  PrincipleActions,
  ProposalActions,
} from './record-actions';
import { itemOf, ProvenanceDrawer } from './provenance-drawer';
import {
  ALL_RECORDS,
  anyNamesPart,
  countAt,
  EVERYWHERE,
  partAt,
  partName,
  placeNodes,
} from './knowledge-places';
import { PartsCard, PartsLoading, PartsPanel } from './parts-panel';
import { SuggestTagsButton } from './suggest-tags-dialog';
import { ContentWidth } from '../../shell/content-width';

/** Long enough to skip a request per keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/** The width at which the tree fits beside the list and leaves its words room; under it the list's filter holds the tree. */
const TREE_FROM_PX = 900;

const KnowledgeTab = { Principles: 'principles', Decisions: 'decisions' } as const;
type KnowledgeTab = (typeof KnowledgeTab)[keyof typeof KnowledgeTab];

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
    <Paper role="status" withBorder px="sm" py={6} bg="var(--mantine-color-yellow-light)">
      <Group gap="xs" justify="space-between" wrap="nowrap">
        <Text size="sm">
          {pending === 1
            ? '1 proposed principle waits for your verdict.'
            : `${String(pending)} proposed principles wait for your verdict.`}
        </Text>
        <Button
          size="compact-sm"
          variant="light"
          color="yellow"
          onClick={() => {
            onShelf(reviewing ? KnowledgeShelf.Current : KnowledgeShelf.Pending);
          }}
        >
          {reviewing ? 'Show Current' : 'Review'}
        </Button>
      </Group>
    </Paper>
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
    // A span, as an empty list says it inside its own line of text.
    <Text component="span" display="block" size="xs" c="dimmed" style={{ pointerEvents: 'auto' }}>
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

/** The view's header; once a project is chosen its tabs and create button sit on the toolbar under the byline. */
function KnowledgeHeader({
  project,
  tabs,
  actions,
}: {
  readonly project?: string;
  readonly tabs?: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <>
      <TitleRow
        title="Knowledge"
        {...(project === undefined ? {} : { meta: <ScopeBadge name={project} /> })}
      />
      <PageIntro
        description="What you, your agents and 10db have recorded for this project."
        {...(tabs === undefined ? {} : { tabs })}
        {...(actions === undefined ? {} : { actions })}
      />
    </>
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
}: {
  readonly project: ProjectViewDto;
  /** A principle a link opened this view on (a resolved Inbox card). */
  readonly linkedPrinciple: PrincipleId | null;
}) {
  const navigate = useNavigate();
  // State, not the prop: closing the drawer drops the id from the URL, and the shelf must stay.
  const [linked] = useState<RecordRef | null>(
    linkedPrinciple ? { kind: KnowledgeItemKind.Principle, id: linkedPrinciple } : null,
  );
  const [tab, setTab] = useState<KnowledgeTab>(KnowledgeTab.Principles);
  const [chosenShelf, setChosenShelf] = useState<KnowledgeShelf | null>(null);
  const [decisionShelf, setDecisionShelf] = useState<KnowledgeShelf>(KnowledgeShelf.Current);
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [filterOpened, setFilterOpened] = useState(false);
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
  const listed =
    tab === KnowledgeTab.Principles ? KnowledgeItemKind.Principle : KnowledgeItemKind.Decision;
  const what = tab === KnowledgeTab.Principles ? 'principles' : 'decisions';
  const records = (tree.data?.records ?? []).filter((r) => r.kind === listed);
  const part = partAt(filters.place);
  // A part that is gone is no place for a new record.
  const newAt = tree.data?.parts.some((p) => p.path === part) === true ? part : null;
  const setPlace = (place: string): void => {
    setFilters((held) => ({ ...held, place }));
  };
  const filterFor = (shelf: KnowledgeShelf): KnowledgeFilter => ({
    projectId: project.id,
    part,
    everywhere: filters.place === EVERYWHERE,
    q,
    shelf: listShelf(shelf),
  });
  // No width at all is a test's document, which is wide; parts that can't be read leave the card to the list.
  const treeBeside = !tree.isError && (width === 0 || width >= TREE_FROM_PX);
  const forAll = countAt(EVERYWHERE, records);
  // Only what is current reaches work.
  const alsoFor = (shelf: KnowledgeShelf): ReactNode =>
    part === null || forAll === 0 || shelf !== KnowledgeShelf.Current ? null : (
      <AlsoReaches what={what} count={forAll} records={records} onPlace={setPlace} />
    );
  const placing = {
    placeName:
      part !== null
        ? partName(part, tree.data?.parts ?? [])
        : filters.place === EVERYWHERE
          ? 'the whole project'
          : null,
    places:
      treeBeside || tree.data === undefined
        ? null
        : {
            projectName: project.name,
            nodes: placeNodes(tree.data, records, filters.place),
          },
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
        project={project.name}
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
            ]}
            value={tab}
            onChange={setTab}
          />
        }
        actions={
          <>
            <SuggestTagsButton
              key={listed}
              project={project}
              kind={listed}
              what={what}
              records={records}
            />
            {tab === KnowledgeTab.Principles ? (
              <NewPrincipleButton project={project} part={newAt} />
            ) : (
              <NewDecisionButton project={project} part={newAt} />
            )}
          </>
        }
      />
      <Stack gap="sm" ref={ref}>
        {tab === KnowledgeTab.Principles ? (
          <PendingBanner pending={pending} shelf={principleShelf} onShelf={setChosenShelf} />
        ) : null}
        <PartsCard
          tree={
            !treeBeside ? null : tree.data === undefined ? (
              <PartsLoading />
            ) : (
              <PartsPanel
                projectName={project.name}
                tree={tree.data}
                records={records}
                what={what}
                place={filters.place}
                onPlace={setPlace}
              />
            )
          }
        >
          {tab === KnowledgeTab.Decisions ? (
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
              actions={(principle) => <PrincipleActions project={project} principle={principle} />}
            />
          )}
        </PartsCard>
      </Stack>
      <ProvenanceDrawer
        project={project}
        record={traced}
        onTrace={setTraced}
        actions={(provenance) => {
          const item = itemOf(provenance);
          if (item === null) return null;
          return item.kind === KnowledgeItemKind.Decision ? (
            <DecisionActions project={project} decision={item} />
          ) : (
            <PrincipleActions project={project} principle={item} />
          );
        }}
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
 * proposals waiting on the builder. These are recorded decisions; 10db's own judgement settings are
 * Settings › Decisions.
 */
export function KnowledgeView() {
  const { project } = useSelectedProject();
  const { principle } = useSearch({ from: '/knowledge' });
  return (
    <Container size={ContentWidth.Page} w="100%">
      <Stack>
        {project ? (
          // Keyed by project so filters, tab and an open provenance never carry into another one.
          <ProjectKnowledge
            key={project.id}
            project={project}
            linkedPrinciple={principle ?? null}
          />
        ) : (
          <KnowledgeHeader />
        )}
      </Stack>
    </Container>
  );
}
