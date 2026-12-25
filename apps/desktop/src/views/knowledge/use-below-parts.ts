import type { ProjectId } from '@10db/contracts';
import { useDebouncedValue } from '@mantine/hooks';
import { useState } from 'react';
import { useFolderPaths, useFoundPaths } from '../../daemon/knowledge-queries';
import { isHeading, typedPath, type BelowParts } from './knowledge-places';

/** Long enough to skip a request per keystroke, short enough to feel live. */
const FIND_DEBOUNCE_MS = 200;

/**
 * What the tree shows below its parts: a folder's files are read when it is first opened, and a search reads the ones
 * whose path holds its words, so a repository of any size costs the first look nothing.
 */
export function useBelowParts(
  project: { readonly id: ProjectId; readonly repoPath: string },
  query: string,
  openFirst: readonly string[] = [],
): { readonly below: BelowParts; readonly open: (nodes: readonly string[]) => void } {
  const [folders, setFolders] = useState(openFirst);
  const [q] = useDebouncedValue(typedPath(query, project.repoPath), FIND_DEBOUNCE_MS);
  const opened = useFolderPaths(project.id, folders);
  const found = useFoundPaths(project.id, query.trim() === '' ? '' : q);
  return {
    below: { opened, found },
    open: (nodes) => {
      const next = nodes.filter((v) => !v.startsWith('/') && !isHeading(v) && !folders.includes(v));
      if (next.length > 0) setFolders([...folders, ...next]);
    },
  };
}
