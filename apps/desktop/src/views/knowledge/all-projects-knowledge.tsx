import { KnowledgeItemKind, KnowledgeScope, type ProjectViewDto } from '@10db/contracts';
import { Badge, Stack } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconStack2 } from '@tabler/icons-react';
import { useState } from 'react';
import type { KnowledgeFilter, RecordRef, TracedRecord } from '../../daemon/knowledge-queries';
import { PageTabs } from '../../shell/page-intro';
import { EVERY_PROJECT_APPLIES } from './applies-to-field';
import { DecisionList } from './decision-list';
import {
  NO_FILTERS,
  SEARCH_DEBOUNCE_MS,
  type FilterState,
  type ListControls,
} from './knowledge-filters';
import { KnowledgeHeader } from './knowledge-header';
import { SCOPE_ALL_PROJECTS } from './knowledge-labels';
import { KnowledgeShelf, listShelf } from './knowledge-shelf';
import { PartsCard } from './parts-panel';
import { PrincipleList } from './principle-list';
import { ProvenanceDrawer } from './provenance-drawer';
import {
  DecisionActions,
  NewDecisionButton,
  NewPrincipleButton,
  PrincipleActions,
  provenanceActions,
} from './record-actions';

/**
 * The records of every project on a page of their own, with how often each principle reaches each project's runs.
 * No part of one repository is offered, and proposals stay with the project that made them.
 */
export function AllProjectsKnowledge({
  project,
}: {
  /** The project chosen in the switcher: the routes and the forms are a project's, and a record can move into it. */
  readonly project: ProjectViewDto;
}) {
  const [tab, setTab] = useState<KnowledgeItemKind>(KnowledgeItemKind.Principle);
  const [shelf, setShelf] = useState<KnowledgeShelf>(KnowledgeShelf.Current);
  const [filters, setFilters] = useState<FilterState>(NO_FILTERS);
  const [filterOpened, setFilterOpened] = useState(false);
  const [q] = useDebouncedValue(filters.q, SEARCH_DEBOUNCE_MS);
  const [traced, setTraced] = useState<TracedRecord | RecordRef | null>(null);
  const filter: KnowledgeFilter = {
    projectId: project.id,
    part: null,
    everywhere: false,
    scope: KnowledgeScope.You,
    q,
    shelf: listShelf(shelf),
  };
  const controls: ListControls = {
    also: null,
    shelves: [
      { shelf: KnowledgeShelf.Current, count: null },
      { shelf: KnowledgeShelf.Past, count: null },
    ],
    shelf,
    onShelf: setShelf,
    filters,
    onFilters: setFilters,
    placeName: 'every project',
    places: null,
    filterOpened,
    onFilterOpened: setFilterOpened,
  };
  return (
    <>
      <KnowledgeHeader
        badge={
          <Badge
            variant="light"
            color="gray"
            tt="none"
            fw={500}
            leftSection={<IconStack2 size={14} stroke={1.5} aria-hidden />}
          >
            {SCOPE_ALL_PROJECTS}
          </Badge>
        }
        description="What agents get in every project, and how often it reached runs in the last 30 days."
        tabs={
          <PageTabs
            label="Knowledge"
            tabs={[
              { value: KnowledgeItemKind.Principle, label: 'Principles' },
              { value: KnowledgeItemKind.Decision, label: 'Decisions' },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
        actions={
          tab === KnowledgeItemKind.Principle ? (
            <NewPrincipleButton project={project} start={EVERY_PROJECT_APPLIES} />
          ) : (
            <NewDecisionButton project={project} start={EVERY_PROJECT_APPLIES} />
          )
        }
      />
      <Stack gap="sm">
        <PartsCard tree={null}>
          {tab === KnowledgeItemKind.Principle ? (
            <PrincipleList
              project={project}
              filter={filter}
              controls={controls}
              onTrace={setTraced}
              openId={traced?.id ?? null}
              reach
              actions={(principle) => <PrincipleActions project={project} principle={principle} />}
            />
          ) : (
            <DecisionList
              project={project}
              filter={filter}
              controls={controls}
              onTrace={setTraced}
              openId={traced?.id ?? null}
              actions={(decision) => <DecisionActions project={project} decision={decision} />}
            />
          )}
        </PartsCard>
      </Stack>
      <ProvenanceDrawer
        project={project}
        record={traced}
        onTrace={setTraced}
        actions={provenanceActions(project)}
        onClose={() => {
          setTraced(null);
        }}
      />
    </>
  );
}
