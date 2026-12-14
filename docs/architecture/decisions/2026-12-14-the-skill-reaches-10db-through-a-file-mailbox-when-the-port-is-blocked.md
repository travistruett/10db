# The skill reaches 10db through a file mailbox when the port is blocked

- **Date:** 2026-12-14

## Decision

When the daemon starts listening, it makes a private folder in its own temp dir (`mkdtemp`, `10db-skill-…`,
mode 0700) and names its real path in `daemon.json` as `mailbox`. The `10db-task` skill calls the loopback port
first. Only when that connect fails does it send the same call through the mailbox:

- It copies the body in as `<id>.body`, then writes `<id>.req.json` (method, path, headers, whether there is a
  body) by rename.
- It waits for the daemon's `<id>.res.json` (status and base64 body), which also lands by rename.

The daemon answers each request with its own `app.fetch` as a Main-listener call. The host, origin and remote
guards, the skill's token check and the skill's route allowlist all judge it exactly as over TCP.

Any agent can write to the folder, so the daemon:

- opens each file with `O_NOFOLLOW` and reads it only when it is a regular file;
- answers only names made of an id and a mailbox suffix;
- appends the request's path to a fixed origin as text, never resolving it as a URL;
- never reads a path a request names.

A file left for five minutes is swept, and the folder is removed when the daemon stops. The mailbox changes
nothing in Codex's configuration or network access. 10db's own lanes are unchanged.

## Why

Codex's default sandbox on macOS is workspace-write with network off, and its seatbelt profile then denies every
connect, loopback and Unix sockets included. So the skill's loopback call failed, and its error told the builder
to allow network access for the session: a step the builder had to take, and a wider opening than 10db needs. The
same profile lets a session write its working directory, `$TMPDIR` and `/tmp`. The daemon and an interactive
Codex session both get the per-user `$TMPDIR` that launchd gives them, so a folder there is one both can reach.
The skill then works in Codex on default settings, and Codex's network access stays exactly as the builder set
it.

The mailbox is a second way in to an API that already takes the skill's token. Because it goes through the same
`app.fetch`, it grants nothing the port doesn't. A session that can write the folder still needs the token from
10db's app data dir to get past the guards, and 10db's own lanes can't read that dir.

Turned down:

- **`sandbox_workspace_write.network_access = true` in `~/.codex/config.toml`.** It opens all network for every
  Codex session, far beyond 10db's port, and rewrites a sandbox default the builder owns.
- **A Codex setting that allows local binding only.** Codex has no loopback-only connect switch for
  workspace-write; the nearest settings open the network proxy or binding, which is still more than one port, and
  the installer would be writing the builder's Codex config.
- **An execpolicy rule that runs `node …/tendb.mjs` outside the sandbox.** It would take a whole interpreter out
  of the sandbox on a path match: anything the agent puts after `node` runs unconfined.
- **A Unix socket plus a Codex permission profile that allows it.** A socket opens only through
  `permissions.<id>.network.unix_sockets`, which needs the `network_proxy` feature. Codex ignores
  `default_permissions` whenever `sandbox_mode` is set, and the profile rewrites the builder's sandbox defaults.

A session in Codex's read-only mode can reach neither the port nor the folder. The skill then says so, naming
the mailbox folder and read-only mode, instead of asking for network access.
