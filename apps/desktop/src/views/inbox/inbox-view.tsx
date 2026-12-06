import { InboxListState } from '@10db/contracts';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { TitleRow } from '../../shell/title-row';
import { InboxPanel } from './inbox-panel';
import { ListedInbox } from './listed-inbox';
import {
  lastInboxSearch,
  withoutFilters,
  withoutQuery,
  rememberSelected,
  withoutTask,
  withReport,
  withState,
} from './inbox-search';
import { InboxShortcuts } from './inbox-shortcuts';
import { InboxTaskDrawer } from './inbox-task-drawer';
import { OpenInbox } from './open-inbox';
import { ReportView } from './report-view';

/** The content's title: the list the panel shows. */
const STATE_TITLES: Record<InboxListState, string> = {
  [InboxListState.Open]: 'Open',
  [InboxListState.Waiting]: 'Waiting',
  [InboxListState.Resolved]: 'Resolved',
};

/**
 * The Inbox: its title row, the panel with Open, Waiting and Resolved, the content for the state the URL
 * names, and the drawer of the task a card's View Task opened (`?task=`). Each state's content is its own
 * component, so Open's keys are only live while Open is shown.
 */
export function InboxView() {
  const search = useSearch({ from: '/inbox' });
  const navigate = useNavigate({ from: '/inbox' });
  const [helpOpen, setHelpOpen] = useState(false);
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  const state = search.state ?? InboxListState.Open;
  // The rail opens the Inbox as it was left, with no task's drawer over it.
  useEffect(() => {
    lastInboxSearch.set(withReport(withoutTask(search), false));
  }, [search]);

  const clearFilters = (): void => {
    void navigate({ search: withoutFilters(withoutQuery(search)), replace: true });
  };

  // The Report covers the panel and its content; Open's keys and drafts are not live under it.
  const reporting = search.report === true;
  const content = (() => {
    switch (state) {
      case InboxListState.Open:
        return (
          <OpenInbox
            search={search}
            listHost={listHost}
            onClearFilters={clearFilters}
            onHelp={() => {
              setHelpOpen(true);
            }}
            onOpenReport={() => {
              void navigate({ search: withReport(search, true) });
            }}
          />
        );
      case InboxListState.Waiting:
      case InboxListState.Resolved:
        return (
          <ListedInbox
            state={state}
            search={search}
            listHost={listHost}
            onClearFilters={clearFilters}
          />
        );
    }
  })();

  const drawer =
    search.task === undefined ? null : (
      <InboxTaskDrawer
        taskId={search.task}
        onClose={() => {
          void navigate({ search: withoutTask(search), replace: true });
        }}
      />
    );

  if (reporting)
    return (
      <>
        <ReportView
          active={search.task === undefined}
          onBack={() => {
            void navigate({ search: withReport(search, false) });
          }}
          onOpenCard={(id) => {
            // A single card's row is keyed by its id, so Open lands on it.
            rememberSelected(InboxListState.Open, id);
            void navigate({
              search: withReport(withState(search, InboxListState.Open), false),
            });
          }}
          onOpenTask={(task) => {
            void navigate({ search: { ...search, task }, replace: true });
          }}
        />
        {drawer}
      </>
    );

  return (
    <>
      <TitleRow
        // The panel's head already says Inbox, so the content names the list it shows.
        title={STATE_TITLES[state]}
      />
      <InboxShortcuts
        opened={helpOpen}
        onClose={() => {
          setHelpOpen(false);
        }}
      />
      <InboxPanel
        state={state}
        search={search}
        onState={(next) => {
          void navigate({ search: withState(search, next) });
        }}
        onSearch={(next) => {
          void navigate({ search: next, replace: true });
        }}
        onListHost={setListHost}
      />
      {content}
      {drawer}
    </>
  );
}
