import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { TitleRow } from '../../shell/title-row';
import { InboxPanel } from './inbox-panel';
import {
  InboxTab,
  lastInboxSearch,
  withoutFilters,
  withoutQuery,
  withoutTask,
  withTab,
} from './inbox-search';
import { InboxShortcuts } from './inbox-shortcuts';
import { InboxTaskDrawer } from './inbox-task-drawer';
import { OpenInbox } from './open-inbox';
import { ResolvedInbox } from './resolved-inbox';
import { UpdatesInbox } from './updates-inbox';

/** The content's title: the list the panel shows. */
const TAB_TITLES: Record<InboxTab, string> = {
  [InboxTab.Decisions]: 'Decisions',
  [InboxTab.Updates]: 'Updates',
  [InboxTab.Resolved]: 'Resolved',
};

/**
 * The Inbox: its title row, the panel with Decisions, Updates and Resolved, the content for the one the URL
 * names, and the drawer of the task a card's View Task opened (`?task=`). Each list's content is its own
 * component, so Decisions' keys are only live while Decisions is shown.
 */
export function InboxView() {
  const search = useSearch({ from: '/inbox' });
  const navigate = useNavigate({ from: '/inbox' });
  const [helpOpen, setHelpOpen] = useState(false);
  const [listHost, setListHost] = useState<HTMLElement | null>(null);
  const tab = search.state ?? InboxTab.Decisions;
  // The rail opens the Inbox as it was left, with no task's drawer over it.
  useEffect(() => {
    lastInboxSearch.set(withoutTask(search));
  }, [search]);

  const clearFilters = (): void => {
    void navigate({ search: withoutFilters(withoutQuery(search)), replace: true });
  };

  const content = (() => {
    switch (tab) {
      case InboxTab.Decisions:
        return (
          <OpenInbox
            search={search}
            listHost={listHost}
            onClearFilters={clearFilters}
            onHelp={() => {
              setHelpOpen(true);
            }}
          />
        );
      case InboxTab.Updates:
        return <UpdatesInbox search={search} listHost={listHost} onClearFilters={clearFilters} />;
      case InboxTab.Resolved:
        return <ResolvedInbox search={search} listHost={listHost} onClearFilters={clearFilters} />;
    }
  })();

  const drawer =
    search.task === undefined ? null : (
      <InboxTaskDrawer
        taskId={search.task}
        onClose={() => {
          // The card under the drawer stays the page shown.
          void navigate({ search: withoutTask(search), replace: true, state: true });
        }}
      />
    );

  return (
    <>
      <TitleRow
        // The panel's head already says Inbox, so the content names the list it shows.
        title={TAB_TITLES[tab]}
      />
      <InboxShortcuts
        opened={helpOpen}
        onClose={() => {
          setHelpOpen(false);
        }}
      />
      <InboxPanel
        tab={tab}
        search={search}
        onTab={(next) => {
          void navigate({ search: withTab(search, next) });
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
