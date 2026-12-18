import { z } from 'zod';

/**
 * The spec files CI's first e2e job runs. Its second job runs every other spec, a new one included, so
 * moving a name in or out of this list is how the two jobs are rebalanced. `first-run` needs a daemon
 * with no project, and sorts first among these. The list is chosen by measured seconds per spec (the
 * median Playwright seconds per spec file, each spec file running in its own fresh daemon) so that the
 * two jobs, each run by two workers that take files in name order, finish together: a job takes about
 * the larger of half its summed seconds and its longest file. The first job holds about 690 s: `inbox`
 * (150 s) and `sessions-radar` (147 s) are its long files. The second holds about 690 s as well, and
 * the other long specs sit there: `loop` (293 s, the longest file), `workbench` (185 s) and
 * `sessions-plan` (149 s). A new spec file lands in the second job, so when one is added, move a spec
 * of similar length from the second group to this list.
 */
const FIRST_GROUP = [
  'first-run',
  'inbox-activity',
  'inbox-phone',
  'inbox',
  'network-hosts',
  'process-per-rigor',
  'project-trust',
  'sessions',
  'sessions-radar',
  'stakeholder-questions',
  'window-csp',
] as const;

/** Matches a first-group spec by its exact basename: Playwright gives a RegExp the absolute path. */
const firstGroup = new RegExp(`/(?:${FIRST_GROUP.join('|')})\\.spec\\.ts$`);

const EVERY_SPEC = '*.spec.ts';

const FileGroup = { First: 'first', Rest: 'rest' } as const;

const FileGroupEnv = z.object({ E2E_FILE_GROUP: z.enum(FileGroup).optional() });

/**
 * The config's `testMatch` and `testIgnore` for the file group `E2E_FILE_GROUP` names, or for every spec
 * when it names none. The two groups use the same pattern, to match and to ignore, so each spec is in
 * exactly one.
 */
export function e2eFileSelection(env: NodeJS.ProcessEnv): {
  testMatch: string | RegExp;
  testIgnore: RegExp | string[];
} {
  // `VAR=` means unset, as it does for the daemon's own environment.
  const named = env['E2E_FILE_GROUP'];
  const { E2E_FILE_GROUP: group } = FileGroupEnv.parse({
    E2E_FILE_GROUP: named === '' ? undefined : named,
  });
  switch (group) {
    case undefined:
      return { testMatch: EVERY_SPEC, testIgnore: [] };
    case FileGroup.First:
      return { testMatch: firstGroup, testIgnore: [] };
    case FileGroup.Rest:
      return { testMatch: EVERY_SPEC, testIgnore: firstGroup };
  }
}
