import type { ProjectId } from '@10db/contracts';
import { useDebouncedValue } from '@mantine/hooks';
import { useMemo, useState } from 'react';
import { useFolderPaths, useFoundPaths } from '../../daemon/knowledge-queries';
import { typedPath, type BelowParts } from './knowledge-places';

/** Long enough to skip a request per keystroke, short enough to feel live. */
const FIND_DEBOUNCE_MS = 200;

/**
 * What the tree shows below its parts: a folder's files are read when it is first opened, and a search reads the ones
 * whose path holds its words, so a repository of any size costs the first look nothing. `kept` are folders open whatever
 * the builder opened: those that hold the chosen place.
 */
export function useBelowParts(
  project: { readonly id: ProjectId; readonly repoPath: string },
  query: string,
  kept: readonly string[] = [],
): { readonly below: BelowParts; readonly open: (nodes: readonly string[]) => void } {
  const [folders, setFolders] = useState<readonly string[]>([]);
  const [q] = useDebouncedValue(typedPath(query, project.repoPath), FIND_DEBOUNCE_MS);
  const opened = useFolderPaths(project.id, [...new Set([...kept, ...folders])]);
  const found = useFoundPaths(project.id, query.trim() === '' ? '' : q);
  return {
    // One object for one answer, as `useFolderPaths` says.
    below: useMemo(() => ({ opened, found }), [opened, found]),
    open: (nodes) => {
      setFolders((held) => {
        const next = nodes.filter((v) => !v.startsWith('/') && !held.includes(v));
        return next.length === 0 ? held : [...held, ...next];
      });
    },
  };
}
