# Save and Clear takes the changed files that import or are imported by the listed ones

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-28-a-landing-that-waits-on-files-says-who-wrote-them-and-can-save-and-clear-them.md`

## Decision

Save and Clear no longer clears exactly the listed files. Before it saves anything it reads the other
uncommitted files in Your folder (`Git.changedPaths`, so never an ignored file) and finds those that import
a listed file or that a listed file imports, then those that import or are imported by any of those, and so
on (`delivery/folder-companions.ts`). It saves, checks and puts back the listed files and these companions
together, by the same copy, SHA-256 check and `Git.restoreFiles` as before.

- Only imports are read: JavaScript and TypeScript (`from '…'`, `import '…'`, `import('…')`,
  `require('…')`, relative paths, `@/` and `~/` by path ending, an `index` file for its folder) and Python
  (`from … import …`, `import …`, relative dots, absolute dotted modules by path ending, `__init__.py` for
  its package). Only a source file is a companion, and only a regular file under 256 KB is read; a link, a
  deleted file or a file past the 500th changed one links nothing.
- More than 20 companions: nothing is saved or removed, and the notice says how many files go with the
  listed ones and names the first three.
- The notice counts the companions in what it cleared. It lists them under "These were not on the landing's
  list, but they use or are used by a file above…", each as `path (goes with other)`. A file that
  `restoreFiles` left, whose partner was put back, is listed apart ("10db could not clear these…") the same
  way, and the notice is then a warning. A companion left while its partner was left too changed nothing and
  is not named.

## Why

On 2026-12-02 Save and Clear on Ampsio's batch `bat_01a21fe7` reset 6 uncommitted files under
`amps/backend/apps/signals/`. Their partner `amps/backend/apps/methods/services/coverage.py` was also
uncommitted, was not on the list, and still imported `COVERAGE_FLAG_DETECTOR_VERSION` from the reset
`signals/constants.py`. Every `manage.py dev_login` then failed with `ImportError`, until the kept copies
were put back. A half-cleared change is worse than either side: the folder no longer runs.

## Trade-offs

- Imports are only one way two files go together. A template and its view, a config and the code that reads
  it, a data file, or two files one run wrote without importing each other are not seen. Nor are other
  languages. The notice lists what was taken so the builder can see it; the kept copies are the way back.
- An absolute Python module matches by the end of a path, so a short name (`utils`) can take in a
  look-alike file. The set is bounded by the uncommitted files, the cap of 20 and the copy made first.
- Over the cap nothing is cleared and the builder must settle the files by hand: the choice is between a
  stuck landing and a large silent reset of work nobody listed, and the second is the one that loses data.

Turned down:

- Refusing whenever a companion exists: leaves the landing stuck on the builder, who has no way past the card
  but committing or discarding by hand, which Save and Clear exists to avoid.
- Running the project's import or build check after the clear and rolling back on failure: runs the
  builder's own code from a daemon answer, takes long, and needs a check per language and project.
