import { useNavigate, useRouterState } from '@tanstack/react-router';

/** Knowledge's `scope` in the address for the records of every project. */
export const ALL_PROJECTS_SCOPE = 'all';

/**
 * Knowledge is a project page that can also show every project's records. The choice is in its address, so the
 * project chosen for the other pages stays as it was. Null where the open page has no such choice.
 */
export function useAllProjectsScope(): {
  readonly chosen: boolean;
  readonly choose: (all: boolean) => void;
} | null {
  const navigate = useNavigate();
  const chosen = useRouterState({
    select: ({ location }) =>
      location.pathname === '/knowledge' ? location.search.scope === ALL_PROJECTS_SCOPE : null,
  });
  if (chosen === null) return null;
  return {
    chosen,
    choose: (all) => {
      void navigate({ to: '/knowledge', search: all ? { scope: ALL_PROJECTS_SCOPE } : {} });
    },
  };
}
