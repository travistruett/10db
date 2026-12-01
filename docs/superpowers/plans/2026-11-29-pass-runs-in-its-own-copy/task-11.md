# Task 11: Open in Editor (the route, the editor choice, the setting)

Read the index's Brief and Global Constraints first. Size: Feature. Track C, after task 2. About 200 lines.

**Files.** New `apps/daemon/src/pass/open-in-editor.ts`; the route in `apps/daemon/src/api/`; the sessions
settings store (`editorApp`); `apps/desktop/src/views/settings/sessions-section.tsx` (Open Folders In);
`pass/AGENTS.md`, `views/settings/AGENTS.md`.

**Implements:** `FolderOpener`, `createFolderOpener`, `EditorLookup`, `chooseEditor`, `POST
/passes/:passId/open-in-editor`. **Calls:** `takeover/opener.ts`'s `RunOpen` shape, `passCheckout`.

**What to build.**

- `chooseEditor`: an explicit setting names its app (`Cursor`, `Visual Studio Code`, `Zed`, `Windsurf`,
  `Sublime Text`, `Nova`, `BBEdit`, `Finder`). `default`: the builder's Launch Services handler for
  `public.source-code` (else `public.plain-text`), read from
  `~/Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist`'s `LSHandlers` with
  `plutil -convert json -o - <file>` and parsed through zod, when its bundle id is one of the list's; else the
  first of the list installed (one `mdfind` by its bundle ids finds it, else `/Applications/<Name>.app` or `~/Applications/<Name>.app` exists); else Finder. Read at each open; no prompt is ever
  shown.
- The route: 409 while the copy isn't standing (`making` before a worktree exists, `retiring`, `gone`); runs
  `open -a <app> <folder>`; a failure answers 502 with "<App> isn't installed or didn't open. Choose another in
  Settings › Sessions."
- The setting: Settings › Sessions › Open Folders In, a Select of "Your Default Editor" and the list.
- `createFolderOpener` takes `RunOpen` as `createOpener` does (a production default), which a unit of it could
  inject; no test is added for it.

**Tests:** none here (task 12's e2e reaches the route).

**Spec:** §8 (Open in Editor), `decisions/2026-11-29-open-in-editor-opens-a-passs-copy-in-the-builders-editor.md`.

**Done when** the route opens the copy in the builder's editor from the dev window, and the setting saves.
