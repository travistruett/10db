# The skill reaches 10db through a file mailbox when the port is blocked

- **Date:** 2026-12-14

## Decision

When the daemon starts listening, it makes a private folder in its own temp dir (`mkdtemp`, `10db-skill-…`,
mode 0700) and names its real path in `daemon.json` as `mailbox`. The `10db-task` skill calls the loopback port
first. Only when that connect itself fails (refused, or denied by a sandbox) does it send the same call through
the mailbox. A call that failed after connecting may have run, so the skill reports it and never sends it again.

- It copies the body in as `<id>.body`, then writes `<id>.req.json` by rename: method, path, headers, whether
  there is a body, when it was sent, and a signature.
- It waits for the daemon's `<id>.res.json` (status and base64 body), which also lands by rename.

The skill's token is never written to the folder. The signature is an HMAC-SHA256, keyed by the token, over the
id, the time, the method, the path, the headers and the body's SHA-256. The daemon drops any `Authorization`
header a request carries. It adds the skill's token itself only when the signature holds, the time is within
five minutes of now and the id has not been taken before. Any other request goes to the API with no credential,
which refuses it as it would over TCP.

The daemon answers each request with its own `app.fetch` as a Main-listener call. The host, origin and remote
guards, the skill's token check and the skill's route allowlist all judge it exactly as over TCP.

Any agent can write to the folder, so the daemon:

- opens each file with `O_NOFOLLOW` and reads it only when it is a regular file with one link;
- reads a request up to 64 KiB and a body up to the attachment limit, checked by size before reading;
- answers only names made of an id and a mailbox suffix;
- appends the request's path to a fixed origin as text, never resolving it as a URL;
- never reads a path a request names;
- never throws on what it finds: an entry it can't read or remove (a folder, a locked file) is logged and left
  unanswered.

A file left for five minutes is swept, and the folder is removed when the daemon stops. The daemon makes no
mailbox when its temp dir is a shared one (`/tmp`, `/var/tmp`), which every lane writes; the skill then has the
port only. The mailbox changes nothing in Codex's configuration or network access. 10db's own lanes are unchanged.

## Why

Codex's default sandbox on macOS is workspace-write with network off, and its seatbelt profile then denies every
connect, loopback and Unix sockets included. So the skill's loopback call failed, and its error told the builder
to allow network access for the session: a step the builder had to take, and a wider opening than 10db needs. The
same profile lets a session write its working directory, `$TMPDIR` and `/tmp`. The daemon and an interactive
Codex session both get the per-user `$TMPDIR` that launchd gives them, so a folder there is one both can reach.
The skill then works in Codex on default settings, and Codex's network access stays exactly as the builder set
it.

The mailbox is a second way in to an API that already takes the skill's token, and it goes through the same
`app.fetch`. A session that can write the folder still needs the token from 10db's app data dir to sign a
request, and 10db's own sessions can't read that dir.

The folder is mode 0700, but that keeps out other users only. Every process of this user can read it, and that
includes 10db's machine-scope chats, whose sandbox denies the app data dir but not the temp dir. A token written
there would reach them, and the token ships batches, starts live evals that bill an account and answers Inbox
cards. So a request carries a signature that is good once, and a copy of a request file is worth nothing.
Answers in the folder can be read the same way until the skill collects them. They hold project data that such a
chat can already read, never a credential.

Naming the folder among the denies of every sandbox profile was the other way to close this. It was turned down:
the folder's name is random, the deny would be a glob in several profiles, and it would not cover readers 10db
does not sandbox.

Not handled yet: if the system's temp cleaner removes the folder while the daemon runs, the daemon does not make
it again until it restarts.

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
