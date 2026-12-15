# apps/desktop/src/hosts

The Macs this window may show besides this one (`~/Agents/notes/10db/specs/2026-11-25-10db-remote-host-design.md`):
the shell's list and Keychain, and the window's store of them.

- The shell owns the list: `window-hosts.json` in the data directory (`src-tauri/src/hosts.rs`), never in the
  daemon's database, and it names no token. A host's id is its url, `https://<name>.ts.net:4319`; `host_url`
  refuses any other scheme, name, port, path or user, as the window's policy does.
- A list that can't be read is an error naming the file, never an empty list: a missing file is the only empty
  one. `host_state`, `daemon_connection`, `select_host` of a host, `save_host` and `remove_host` fail with it, so
  a corrupt file is never overwritten, and the sidecar doesn't start at launch. `main.tsx` shows
  `host-state-unreadable.tsx` in place of the app (`shownAtLoad` in `shown-mac.ts`), never This Mac; its Use This
  Mac is `select_host(null)`, which renames bad JSON to `window-hosts.json.unreadable` and starts with no hosts.
  Settings › Host shows the error in place of its list.
- A host's token is a generic password in the login Keychain (`src-tauri/src/host_tokens.rs`), service
  `<bundle identifier>.hosts`, account the url, so the dev shell and the installed app never share items. The
  shell asks whether an item exists from its attributes alone, which shows no dialog, and reads the secret
  only for the selected host, once per launch. A refusal (locked, denied) is kept until
  `readHostState({ retry: true })`, so a denied dialog never comes back by itself: `host_state` answers it as
  `keychainError`, the host reads unpaired and nothing is deleted. An unsigned dev build is a new
  app to the Keychain at each rebuild, so macOS asks again before it hands over the selected host's secret.
- A 401 never deletes a token. Another 10db answering on the host's address (a second daemon on port 4319) gives
  the same 401 as a revoke, so `watchedHostFetch` calls `rejectHostToken` (`reject_host_token`), which marks the url
  rejected in the shell's memory for its launch: the host reads `paired: false, rejected: true`, the item stays,
  and the window reloads to Pair Again. `readHostState({ retry: true })`, `save_host`, `remove_host` and a restart
  clear the mark. For a rejected host Pair Again keeps its code field and adds Retry and Remove <host>, which sends
  no revoke; `remove_host` drops a rejected host's entry even when the Keychain won't delete its item, since that
  key no longer opens the host and a later `save_host` overwrites it.
- `host-store.ts` is the only module that invokes the host commands. A switch (`selectHost`, `removeHost` of the
  selected host, `saveHost`) reloads the window once the shell returns: to a host the shell stops this Mac's
  daemon before it writes the selection; to This Mac it writes it, then starts the daemon. Every switch ends with
  the sidecar matching the selection on disk, failed or not. `TENDB_EXTERNAL_DAEMON=1` never starts or stops one.
  Quit waits for a running switch to end before it stops the daemon, and refuses any switch after it
  (`src-tauri/src/switch_gate.rs`), so the app never exits between a switch's stop and its write.
- A lookup the shell already knows the answer to never waits on a Keychain dialog open for another host; only
  questions the Keychain must answer take turns, one dialog at a time.
- `isLeavingHost()` is true from the start of a switch away until the reload, so a 401 watcher stands down.
- `resolveConnection` (`daemon/connection.ts`) asks `host_state` first: a selected host that is unpaired throws
  `HostUnpairedError` and `daemon_connection` is never called for it. Its first call of a load pins the selection;
  a later call that reads another reloads and never resolves, because the provider re-resolves on every failed
  health tick and a tick lands inside every switch.
- Remote means `useRemoteHost()` (`useDaemon().connection.host`), or `hostIsRemote()` outside React. Never compare
  addresses.
- A token lives only in the Keychain, the shell's memory and the window's memory: never a file, web storage, a URL,
  a log line or an error's text.
- Add Host (`add-host-modal.tsx`, in Settings › Host and the switcher) and Pair Again (`pair-again.tsx`) pair through
  `pair-host.ts`: `POST /devices/pair` with no credential, then `saveHost`. Add Host for a url already listed and
  not rejected asks for no code and offers Show <host> (`selectHost`), disabled when it is the host shown: pairing
  again would leave a second device for this Mac on the host. A rejected one pairs. `main.tsx` mounts at once and reads
  `host_state` before it builds the app, showing `host-state-loading.tsx` ("Finding the Mac this window shows…",
  after the page-loading delay) while it waits, which can be on a Keychain dialog; it shows Pair Again in place of the app for an unpaired selection; with `keychainError` it offers
  Retry (`retry: true`) and Use This Mac, no code. A host connection's fetch is `watchedHostFetch`, and
  `/events/head` checks its token once at load.
- `host-switcher.tsx` is the menu of Macs (This Mac, each host, an unpaired one marked Pair Again, Add Host), in the
  rail's foot (in the app, with or without a saved host, so the window always names its Mac) and in Settings › Host. Leaving This Mac while tasks run (`useBusyLaneCount`, the
  tray's count) asks first, as it does while that count is unread or unreadable. Remove of the shown host passes `revoke` (`DELETE /devices/me`, best effort) to
  `removeHost`, which runs it once the watcher stands down; another host gets no request, so its confirm says to
  revoke this Mac in that host's Devices.
- For a paired host `main.tsx` gives the provider `connectingScreen`: `host-unreachable.tsx` says "Connecting to
  <name>…", then from the first failed attempt that it is unreachable, for how long, Details, Retry and Use This
  Mac (`use-this-mac.tsx`), never "Starting 10db…". Reconnecting (the title row's pill and its card) says the host is unreachable, for how long, and offers Retry and Use This Mac; a
  protocol mismatch says which side is older, the host's commit and how to update (`make install-app`, or Use This Mac, whose daemon fetches the update for its Update button or installs it by itself; a host that is older is updated on that Mac the same way, then Retry), and offers Use This Mac too.
