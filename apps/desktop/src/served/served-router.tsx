import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  redirect,
  useNavigate,
  type RouterHistory,
} from '@tanstack/react-router';
import { Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { fetchRowOf, useInboxRows } from '../daemon/inbox-queries';
import { useDaemon } from '../daemon/provider';
import { useInbox } from '../daemon/queries';
import { AppError } from '../shell/app-error';
import { appRoutes } from '../routes';
import { InboxItemId, InboxListState } from '@10db/contracts';
import { InboxTab, ON_CARD, rememberSelected } from '../views/inbox/inbox-search';
import { useInOpenChat } from '../views/inbox/open-chat-cards';
import { ResolvedContent } from '../views/inbox/resolved-content';
import { SettingsSectionKey } from '../views/settings/sections';
import { ServedFrame } from './served-frame';

/** An address 10db has no page for, such as an old link. */
function NoSuchPage() {
  return (
    <Stack gap="xs" mt="xl" align="center">
      <Text>10db has no page at that address.</Text>
      <Link to="/sessions">Go to Sessions</Link>
    </Stack>
  );
}

const rootRoute = createRootRoute({
  component: ServedFrame,
  errorComponent: AppError,
  notFoundComponent: NoSuchPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router redirects by throwing.
    throw redirect({ to: '/sessions' });
  },
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  beforeLoad: () => {
    // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router redirects by throwing.
    throw redirect({
      to: '/settings/$section',
      params: { section: SettingsSectionKey.General },
      state: { phoneList: true },
    });
  },
});

// A notification can outlive the question. Never substitute the first unrelated Open row.
const inboxCardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/inbox/$id',
  component: function NotificationRoute() {
    const params: { id: string } = inboxCardRoute.useParams();
    const id = InboxItemId.safeParse(params.id);
    if (!id.success) return <Link to="/inbox">Back to the Inbox</Link>;
    return <NotificationTarget id={id.data} />;
  },
});

function NotificationTarget({ id }: { readonly id: InboxItemId }) {
  const { client } = useDaemon();
  const navigate = useNavigate();
  const open = useInbox();
  const list = useInboxRows({ state: InboxListState.Open });
  const inChat = useInOpenChat();
  const current = open.data?.some((item) => item.id === id);
  const row = list.rows.find((entry) => entry.items.some((item) => item.id === id));
  const hidden = row?.items.every(inChat);
  const resolved = useQuery({
    queryKey: ['notification-resolution', id],
    enabled: current === false,
    queryFn: async () => {
      const found = await fetchRowOf(client, { state: InboxListState.Resolved }, id);
      return found?.items.find((item) => item.id === id) ?? null;
    },
  });

  useEffect(() => {
    if (!current || hidden || list.error || list.moreError) return;
    if (!row) {
      if (list.hasMore && !list.loadingMore) list.loadMore();
      return;
    }
    rememberSelected(InboxTab.Decisions, row.key);
    // The entry opens on the card, not on the list the bare address shows.
    void navigate({ to: '/inbox', replace: true, state: ON_CARD });
  }, [current, hidden, id, list, navigate, row]);

  const failed = open.error ?? (current ? (list.error ?? list.moreError) : resolved.error);
  const item = current === false ? resolved.data : null;
  const checking =
    current === undefined ||
    (current
      ? !hidden && (list.isPending || list.hasMore || row !== undefined)
      : resolved.isPending);
  return (
    <Stack gap="sm" p="md">
      {failed ? (
        <Text>Couldn’t check this notification. Try again when connected.</Text>
      ) : checking ? (
        <Text>Checking this notification…</Text>
      ) : item ? (
        <>
          <Text fw={600}>Already resolved</Text>
          <ResolvedContent item={item} />
        </>
      ) : (
        <Text>This card is no longer in your Open Inbox.</Text>
      )}
      <Link to="/inbox">Back to the Inbox</Link>
    </Stack>
  );
}

const routeTree = rootRoute.addChildren([
  indexRoute,
  settingsIndexRoute,
  inboxCardRoute,
  ...appRoutes(rootRoute),
]);

/** The phone's router, under `/app`, where the daemon serves it. */
export function createServedRouter(history?: RouterHistory) {
  return createRouter({
    routeTree,
    basepath: '/app',
    defaultPreload: 'intent',
    ...(history ? { history } : {}),
  });
}
