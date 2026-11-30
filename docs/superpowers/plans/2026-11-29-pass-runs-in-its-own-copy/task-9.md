# Task 9: pictures, sign-in, the Preview window and the dev UI token at the copy's address

Read the index's Brief and Global Constraints first. Size: Core (a credential's origin). Track B, after task 7;
beside task 8. About 350 lines.

**Files.**

- `apps/daemon/src/pictures/copy-task.ts` (`TaskCopy.appUrl`, `copyOfTask` for a pass task),
  `pictures/pictures.ts` (`resolveSite`, `siteStands`), `pictures/AGENTS.md`.
- `apps/daemon/src/pass/view.ts` (`PassViewDto` carries `pass.copy.appUrl`).
- `apps/daemon/src/api/app.ts`: `POST /projects/:projectId/preview/sign-in` signs in at the live pass's copy
  address when the project has a ready pass.
- New `apps/daemon/src/screens/dev-ui-origins.ts`; its callers: the daemon's CORS check, Open Page's hand-off
  (`handOffTo`), the pictures browser's daemon reach (`pictures/origin-guard.ts`, `proxyAllows`).
- The desktop: `views/workbench/open-page-button.tsx` and the Preview window's open (`useOpenPage`) take the
  pass's address; `apps/desktop/src-tauri/src/preview.rs` already checks the page's origin against the address
  it was opened with.

**Implements:** `TaskCopy`, `copyOfTask`, `devUiOrigins`. **Calls:** `passCheckout`, `passOfBatch`,
`readStorageState`, `runSignIn`.

**State-table rows:** none of spec §11; spec §5.5.

**What to build.**

- `copyOfTask` answers a pass task's copy (`copyId`, `folder`, `appUrl` from `pass.copy.appUrl`) while the copy
  is `ready`. `resolveSite` gives every kind of picture of a pass page, before included, that site; a pass page
  whose copy is not `ready` takes none. A local copy keeps its built path.
- Storage state per copy is task 7's (`signedInLoad`, `forgetCopyStorageState`); this card uses it for
  pictures and the Preview window's sign-in.
- `devUiOrigins`: the configured origin, plus `new URL(pass.copy.appUrl).origin` for each live pass of the
  project whose `appUrl` origin equals the configured one. Read at each request; no cache.

**Tests.**

1. `screens/dev-ui-origins.test.ts` (real SQLite): the configured origin; a live pass copy of the project whose
   address has it, admitted; the same project's pass once closed, not; another project's live pass copy, not.
   `Value: protects=the dev UI token reaches only 10db's own UI; fails_when=another project's copy or a closed
   pass's port is admitted; why_new=permissions; no_claim=CORS wiring`.

**Spec:** §5.5, §7 (the dev UI token).

**Done when** the test is green after red, and in the dev window a pass on 10db takes pictures of its copy and
Open in Browser shows the copy's UI with data.
