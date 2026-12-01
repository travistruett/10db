import { AreaRole, type AreaDef } from '@10db/contracts';
import { areaMatches } from '../guard';

/** What a file with these extensions is made of when the project has not marked its pages: the frontend. */
const UI_EXTENSIONS = ['tsx', 'jsx', 'vue', 'svelte', 'astro', 'html', 'css', 'scss'] as const;

/** A file that checks the frontend or explains it is not the frontend: tests, end-to-end specs, Markdown. */
const NOT_FRONTEND = [/\.(test|spec)\.[^/]+$/, /(^|\/)e2e\//, /\.md$/];

const isUiFile = (path: string): boolean =>
  UI_EXTENSIONS.some((extension) => path.endsWith(`.${extension}`));

/** What the files an implement step changed mean for the QA step that may follow it. */
export interface QaRouting {
  /** The first changed frontend file: a QA step is added when none follows. Null when none changed. */
  readonly forcedBy: string | null;
  /** Whether the change is documentation only, so a QA step planned straight after it is left out. */
  readonly docsOnly: boolean;
}

/**
 * The first changed file that is part of the project's frontend, or null when the change touches none.
 * With page or shared areas marked, a file counts when one of their globs matches it; a project with none
 * marked counts UI file extensions. Tests, end-to-end specs and Markdown never count.
 */
export function qaForcedBy(
  files: readonly string[],
  areas: readonly Pick<AreaDef, 'role' | 'globs'>[],
): string | null {
  const marked = areas.filter((a) => a.role === AreaRole.Page || a.role === AreaRole.Shared);
  const inFrontend = (path: string): boolean =>
    marked.length > 0
      ? marked.some((a) => a.globs.some((glob) => areaMatches(path, glob)))
      : isUiFile(path);
  return files.find((f) => !NOT_FRONTEND.some((p) => p.test(f)) && inFrontend(f)) ?? null;
}
