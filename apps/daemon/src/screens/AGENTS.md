# apps/daemon/src/screens

- Linear read settings disclose workspace and viewer identity. Both the render and dev UI read
  registries refuse that GET.

- `screens/` is Shape's `see_screen` (spec §5.5, `decisions/2026-11-03-plan-sees-the-app-through-screenshots-not-a-browser.md`): `broker.ts` is the rendezvous the app's window long-polls (`POST /screens/claim`) and answers (`/screens/:id/image`, `/refuse`), in memory, so a request writes no row; `screens.ts` asks it, checks the picture by its bytes (`conversation/image-check.ts`), keeps it under `<shapes>/<id>/screens/` and writes the transcript rows. `render-access.ts` is what a request's **render token** may do: a GET of a route a screen shows. **Every GET the daemon serves is named there, allowed or refused with a reason** (`api/render-reads.test.ts` fails for one in neither), so a new GET route, a read that writes or runs a command above all, must be classified in the same change. `api` takes it as `ScreenRoutes` in `ApiDeps`; a window's token alone (the UI token, or a paired device's on the share listener) reaches the screen routes.
- More than one window may ask: this Mac's (hidden at login) and a paired device's, whose claim comes over the share
  listener (`decisions/2026-11-28-a-paired-devices-visible-window-draws-screens.md`). Each ask says whether its
  window is in sight (`ScreenClaimInput`; none reads as visible). `broker.ts` hands a request to a visible window
  first, oldest first; with only hidden ones asking it holds the request for `VISIBLE_WINDOW_GRACE_MS`, and while a
  visible window still has a claimed request open, then hands it to a hidden one, which refuses. One grace timer per
  held request; the request's own 20 s limit still ends it. The claim route names the asking window (`this_mac`,
  or `device:<id>`): a window draws one request at a time and asks again only once it has answered, so its ask
  while it still holds an unanswered request means the long-poll that carried it died, and the broker puts that
  request back (`putBack`) for this ask. A claim whose request aborted as it was handed releases the request. A device's claim answers `token: 'window'`
  (`WINDOW_READS`): the render token stays here, and the device's frame reads with its window's token and
  `Tendb-Screen-Read: 1`, which `api/credential.ts` turns into the render principal, so `render-access.ts` holds it.
- `dev-ui-origins.ts` (`devUiOrigins`): the browser origins that are 10db's own dev UI: the configured one, and the app
  origin of each live pass copy (open, closing or abandoning, copy `ready`) of a project whose app address has the
  configured origin. It is read at each request, never cached, by the daemon's CORS check, `/health` (so the desktop's
  Open Page hands the dev UI token to a copy) and the pictures browser's daemon reach.
