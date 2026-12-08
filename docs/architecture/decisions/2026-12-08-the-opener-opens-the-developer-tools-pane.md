# The opener opens one System Settings pane, Developer Tools

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-11-13-the-opener-opens-confirmed-https-links.md`

## Decision

The opener's allow list in `apps/desktop/src-tauri/capabilities/default.json` gains one entry: the exact address
`x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_DevTools` (the `?` written `[?]`
so the glob reads it literally), Privacy & Security › Developer Tools. It is
`DEVELOPER_TOOLS_SETTINGS_URL` in `packages/contracts`.

An Inbox card reaches it only through `CardOpens`'s `macos_settings` variant, whose `pane` is the one key
`developer-tools`: the daemon names a pane from a closed set and never an address, and the UI maps the key to the
constant. The https rule is unchanged: a link from agent text still opens only an `https:` address after the native
confirm, and the allow list opens nothing wider than this pane.

`apps/desktop/src/desktop/opener-scope.test.ts` checks that the list's only non-https entry is that address.

The card is the Gatekeeper suggestion (`apps/daemon/src/load/gatekeeper-card.ts`).

## Why

Developer Tools is where macOS lets a program's children skip Gatekeeper's per-program scan, which cost 20-30% of a
core on a loaded Mac. The pane is the builder's to change, and 10db can't read its list, so the card links to it and
asks nothing else. The pane opens no page and sends nothing out, so it needs no confirm, and an address with no
wildcard can't be widened by card text.

Turned down: a `https` link to Apple's support page (it doesn't open the pane), and a general `x-apple.systempreferences:*`
entry (it would open any pane from any script in the webview).
