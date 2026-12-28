import { ActionIcon } from '@mantine/core';
import { IconChevronLeft, IconListDetails } from '@tabler/icons-react';
import { Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDaemon } from '../daemon/provider';
import { useEventStream } from '../daemon/events';
import { FirstRunGate } from '../shell/first-run-gate';
import { FrameSlotsContext, type FrameSlots } from '../shell/frame-slots';
import { ProjectSwitcher } from '../shell/project-switcher';
import { RAIL_ITEMS, RailSection, railSectionForPath } from '../shell/rail-items';
import { ReconnectingIndicator } from '../shell/reconnecting-indicator';
import { UnsavedGuardProvider } from '../shell/unsaved-guard';
import { UpdateButton } from '../shell/update-button';
import { CantReachMacBanner } from './cant-reach-mac';
import { isListFirst, opensFromPage, showsList } from './list-page';
import { MorePage } from './more-page';
import { useNotificationCleanup } from './notification-cleanup';
import { Places } from './places';
import { PushBanner } from './push-banner';
import { resyncPush } from './push-subscription';
import { useReloadWhenStuck } from './reload-when-stuck';
import { z } from 'zod';
import classes from './served-frame.module.css';

/** What the worker posts when the push service rotated the subscription (sw.js). */
const PushResync = z.object({ type: z.literal('push-resync') });

/** The sections about one project, where the bar shows which one and switches it. */
const PROJECT_SECTIONS: ReadonlySet<RailSection> = new Set([
  RailSection.Goals,
  RailSection.Board,
  RailSection.Workbench,
  RailSection.Knowledge,
  RailSection.Evals,
]);

/**
 * The phone's frame: the window's views, one page at a time. A section with a list (Sessions, the Inbox, Radar,
 * Settings) opens on the list, whole; a row opens its page over it with a back button in the bar and no places
 * below, so a conversation has the whole screen. Each step is a history entry, so the phone's own Back walks the
 * same way. Views draw into it as they do into the window's (`FrameSlotsContext`).
 */
export function ServedFrame() {
  return (
    <FirstRunGate>
      <Frame />
    </FirstRunGate>
  );
}

function Frame() {
  useReloadWhenStuck();
  useEventStream();
  useNotificationCleanup();
  usePushResync();
  const router = useRouter();
  const place = useRouterState({ select: (state) => state.location });
  const [titleHost, setTitleHost] = useState<HTMLElement | null>(null);
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null);
  const [drawerHost, setDrawerHost] = useState<HTMLElement | null>(null);
  const [hasPanel, setHasPanel] = useState(false);

  const section = railSectionForPath(place.pathname);
  const listFirst = isListFirst(place.pathname);
  const moreOpen = place.state.phoneMore === true;
  // A list-first section's list shows from the address alone, before the view has drawn its panel.
  const listShown = showsList(place) && (hasPanel || listFirst);
  /** A row's page over its list: no places below it, and Back in the bar. */
  const onPage = listFirst && !listShown;
  /** A list opened from the bar over its page (the Workbench's queue), which Back closes. */
  const listOverPage = listShown && !listFirst && !moreOpen;

  // Whether the entry before this one is a step up from here (this section's list, or the page this one was opened
  // from), so Back in the bar can go to it as the phone's does.
  const cameFromAbove = useRef(false);
  const before = useRef({ index: place.state.__TSR_index, section, listShown });
  const fromPage = opensFromPage(place.pathname);
  useEffect(() => {
    const was = before.current;
    const index = place.state.__TSR_index;
    if (index !== was.index)
      cameFromAbove.current =
        index === was.index + 1 &&
        was.section === section &&
        (was.listShown || fromPage) &&
        !moreOpen;
    before.current = { index, section, listShown };
  }, [place.state.__TSR_index, section, listShown, moreOpen, fromPage]);

  const registerPanel = useCallback(() => {
    setHasPanel(true);
    return () => {
      setHasPanel(false);
    };
  }, []);
  /** Another entry at the same address, for a step the address does not say. */
  const step = (state: { phoneList?: boolean; phoneMore?: boolean }): void => {
    router.history.push(router.history.location.href, state);
  };
  const showPanel = (): void => {
    if (!showsList(router.latestLocation)) step({ phoneList: true });
  };
  const closeSheet = (): void => {
    // A pick that has an address of its own goes there right after this call, and that shows its page.
    setTimeout(() => {
      if (showsList(router.latestLocation)) step({ phoneList: false });
    });
  };
  const back = (): void => {
    if (cameFromAbove.current) {
      router.history.back();
      return;
    }
    const to = section === null ? '/sessions' : RAIL_ITEMS[section].route;
    // Opened from elsewhere (a notification, a link): the list takes this page's place.
    if (section === RailSection.Settings)
      router.history.replace(router.history.location.href, { phoneList: true });
    else void router.navigate({ to, replace: true, state: { phoneList: true } });
  };

  const panelShown = hasPanel && listShown;
  const slots: FrameSlots = {
    titleHost,
    panelHost,
    drawerHost,
    panelShown,
    // The phone's panel never stands beside the content.
    panelOverContent: panelShown,
    listFirst: true,
    showPanel,
    closeSheet,
    registerPanel,
  };

  return (
    <FrameSlotsContext value={slots}>
      <UnsavedGuardProvider>
        <div className={classes['root']} data-page={onPage ? '' : undefined}>
          {/* On a list the panel's own head is the bar, so this one holds only the connection's pill. */}
          <div
            className={classes['bar']}
            data-list={(listShown && !listOverPage) || moreOpen ? '' : undefined}
          >
            {onPage || listOverPage ? (
              <ActionIcon
                variant="subtle"
                color="gray"
                size={36}
                aria-label="Back"
                onClick={() => {
                  if (listOverPage) router.history.back();
                  else back();
                }}
              >
                <IconChevronLeft size={24} stroke={1.8} />
              </ActionIcon>
            ) : hasPanel && !listShown ? (
              <ActionIcon
                variant="subtle"
                color="gray"
                size={36}
                aria-label="Show the list"
                onClick={showPanel}
              >
                <IconListDetails size={20} stroke={1.6} />
              </ActionIcon>
            ) : null}
            {section !== null && PROJECT_SECTIONS.has(section) ? (
              <ProjectSwitcher place="bar" />
            ) : null}
            <div ref={setTitleHost} className={classes['titleHost']} />
            <ReconnectingIndicator />
            {onPage ? null : <UpdateButton />}
          </div>
          <div className={classes['stage']}>
            {/* Under a list or More the page stays mounted, out of reach. */}
            <div
              className={classes['content']}
              data-page={onPage ? '' : undefined}
              inert={panelShown || moreOpen}
            >
              <main className={classes['main']}>
                <Outlet />
              </main>
              <div ref={setDrawerHost} className={classes['drawerLayer']} />
            </div>
            <div
              ref={setPanelHost}
              className={classes['panel']}
              data-shown={panelShown ? '' : undefined}
              inert={moreOpen}
            />
            {moreOpen ? (
              <div className={classes['more']}>
                <MorePage />
              </div>
            ) : null}
          </div>
          <CantReachMacBanner />
          {onPage ? null : (
            <>
              <PushBanner />
              <Places
                current={section}
                moreOpen={moreOpen}
                onMore={() => {
                  if (moreOpen) router.history.back();
                  else step({ phoneMore: true });
                }}
              />
            </>
          )}
        </div>
      </UnsavedGuardProvider>
    </FrameSlotsContext>
  );
}

/** Keeps the Mac's copy of this phone's push subscription current. */
function usePushResync(): void {
  const { client } = useDaemon();
  // The Mac may have lost this phone's subscription while the app was closed.
  useEffect(() => {
    const resync = (): void => {
      resyncPush(client).catch(() => undefined);
    };
    resync();
    if (!('serviceWorker' in navigator)) return undefined;
    // The worker says so when the push service rotated the subscription under an open page.
    const heard = (message: MessageEvent): void => {
      if (PushResync.safeParse(message.data).success) resync();
    };
    const workers = navigator.serviceWorker;
    workers.addEventListener('message', heard);
    return () => {
      workers.removeEventListener('message', heard);
    };
  }, [client]);
}
