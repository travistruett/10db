# Task 6: infer the copy's served command from the web package's dev script

Read the index's Brief and Global Constraints first. Size: Feature (a pure rule table and its reader). Track B,
after task 2. About 300 lines.

**Files.** New `apps/daemon/src/preview/serve-command.ts` (pure) and `preview/serve-inputs.ts` (reads the
inputs at the start commit); `preview/index.ts`; `preview/AGENTS.md`. A zod schema for the `package.json` fields
read (`scripts`, `packageManager`, `workspaces`) in `packages/contracts`.

**Implements:** `PackageManager`, `Framework`, `WebPackage`, `ServeCommand`, `webPackageOf`,
`inferServeCommand`. **Calls:** `Git.bytesAt` and `fileAt` (as `folders/committed-file.ts` reads), the pass's
page areas' globs.

**State-table rows:** none directly; it feeds rows C, D and G (task 7).

**What to build.** Spec §5.2 exactly:

- `webPackageOf`: the nearest folder at or above the page areas' files with a `package.json` that has a `dev`,
  the preview command's script, or `start`; ties go to the folder holding the most page files. The package
  manager is the lockfile's in that folder or at the workspace root; with no lockfile, `packageManager` in
  `package.json`, else npm.
- `inferServeCommand`: the script (the preview command's when it is `<pm> [--dir X|--filter X|-C X] <script>`,
  else `dev`, else `start`); a single command is run through `<pm> --dir <dir> exec <command> <args>` with its
  own port and host args dropped and the table's added; a chained one runs `<pm> --dir <dir> run <script>`
  with `namesPort: false`. Parse the script with the shell-word reader the Workbench setup has
  (`folders/shell-word.ts`); a script it can't read is chained.
- `serve-inputs.ts`: reads every `package.json` the lockfiles name, and the root's, at the start commit, each
  through the schema; a file that doesn't parse counts as absent. Never the copy's working tree.
- The caller (task 7) saves a `namesPort` command to `previewCommand` through `patchProject`.

**Tests.**

1. `preview/serve-command.test.ts`, one table test: a row per table line of spec §5.2 (Vite with a pinned
   port, Next, Astro, Nuxt, webpack, react-scripts, other, a chained script, a preview command naming a
   script, the three repositories' real scripts quoted in spec §5.2 item 4) and `webPackageOf` for a root and
   two nested packages. `Value: protects=the port-taking form of each framework's dev command; fails_when=a
   framework's flags or the package chosen change; why_new=pure rule table; no_claim=the framework honours
   the flags`.

**Spec:** §5.1 item 2, §5.2.

**Done when** the table test is green after red, and the three repositories' commands in spec §5.2 come out
of it exactly.
