import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useEffectEvent } from 'react';
import { useOpenChats } from '../daemon/chat-queries';
import { startFreshTab } from '../views/sessions/start-fresh-tab';
import { sessionKey } from '../views/sessions/session-keys';
import { useSelectedProject } from './selected-project';

/**
 * ⌘T (New Session) and ⌘⇧N (New Plan) from any view other than Sessions open Sessions on a fresh tab at the
 * end of the strip, in the selected project. On Sessions the screen's own keys take them, beside the tab that is open.
 */
export function useNewSessionKey(): void {
  const navigate = useNavigate();
  const { projects, project } = useSelectedProject();
  const open = useOpenChats();
  const onSessions = useRouterState({
    select: (state) => state.location.pathname === '/sessions',
  });
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const key = sessionKey(
      {
        key: event.key,
        meta: event.metaKey,
        shift: event.shiftKey,
        ctrl: event.ctrlKey,
        alt: event.altKey,
      },
      { onSessions, escapeTaken: false },
    );
    if ((key?.kind !== 'new' && key?.kind !== 'new_plan') || onSessions) return;
    event.preventDefault();
    const id = startFreshTab(
      projects.data ?? [],
      project?.id ?? null,
      open.data?.length ?? 0,
      key.kind === 'new_plan',
    );
    if (id === null) return;
    void navigate({ to: '/sessions', search: { fresh: id } });
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      onKeyDown(event);
    };
    document.addEventListener('keydown', listener);
    return () => {
      document.removeEventListener('keydown', listener);
    };
  }, []);
}
