import { SegmentedControl } from '@mantine/core';
import type { ReactNode } from 'react';
import { PLAN_PANEL_NAME } from './plan/plan-words';
import classes from './session-pages.module.css';

/** The phone's pages of one session, one at a time where the window puts them side by side. */
export const SessionPage = { Chat: 'chat', Plan: 'plan', Changes: 'changes' } as const;
export type SessionPage = (typeof SessionPage)[keyof typeof SessionPage];

function isSessionPage(value: string): value is SessionPage {
  return Object.values(SessionPage).some((page) => page === value);
}

export interface SessionPagesProps {
  readonly page: SessionPage;
  readonly onPage: (page: SessionPage) => void;
  /** How many rows the plan holds; null where the session can't have one, which leaves its page out. */
  readonly planRows: number | null;
  readonly plan: ReactNode;
  /** The lines added and removed; null while nothing has changed, which leaves the page out. */
  readonly changed: { readonly added: number; readonly removed: number } | null;
  readonly changes: ReactNode;
  readonly children: ReactNode;
}

/**
 * A session on the phone: Chat, its Plan and its Changes as whole pages, with the switch between them under the
 * title. The conversation stays mounted beneath the other two, so it keeps its place and its draft.
 */
export function SessionPages({
  page,
  onPage,
  planRows,
  plan,
  changed,
  changes,
  children,
}: SessionPagesProps) {
  const offered: { value: SessionPage; label: ReactNode }[] = [
    { value: SessionPage.Chat, label: 'Chat' },
    ...(planRows === null
      ? []
      : [
          {
            value: SessionPage.Plan,
            label: (
              <>
                {PLAN_PANEL_NAME}
                {planRows === 0 ? null : <span className={classes['count']}>{planRows}</span>}
              </>
            ),
          },
        ]),
    ...(changed === null
      ? []
      : [
          {
            value: SessionPage.Changes,
            label: (
              <>
                Changes
                <span className={classes['count']}>
                  <span className={classes['added']}>+{changed.added}</span>{' '}
                  <span className={classes['removed']}>−{changed.removed}</span>
                </span>
              </>
            ),
          },
        ]),
  ];
  // A page whose switch has gone (the changes were committed away) falls back to the conversation.
  const shown = offered.some((one) => one.value === page) ? page : SessionPage.Chat;
  return (
    <div className={classes['pages']}>
      {offered.length < 2 ? null : (
        <div className={classes['switch']}>
          <SegmentedControl
            fullWidth
            size="sm"
            aria-label="Session page"
            data={offered}
            value={shown}
            onChange={(value) => {
              if (isSessionPage(value)) onPage(value);
            }}
          />
        </div>
      )}
      <div className={classes['stage']}>
        <div className={classes['chat']} inert={shown !== SessionPage.Chat}>
          {children}
        </div>
        {shown === SessionPage.Chat ? null : (
          <section
            className={classes['over']}
            aria-label={shown === SessionPage.Plan ? PLAN_PANEL_NAME : 'Changes'}
          >
            {shown === SessionPage.Plan ? plan : <div className={classes['scroll']}>{changes}</div>}
          </section>
        )}
      </div>
    </div>
  );
}
