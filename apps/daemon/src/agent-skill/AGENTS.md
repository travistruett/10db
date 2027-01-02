# apps/daemon/src/agent-skill

Installs the `10db-task` skill the app ships into `<builderHome>/.10db/skills/10db-task` and links it at
`~/.claude/skills/10db-task` (Claude Code) and `~/.agents/skills/10db-task` (Codex).

- The home is always `builderHome`, never `homedir()`; every test passes a temp home and a temp shipped dir.
- A link path is judged by where it resolves, not by its text. Only a missing path or a link to nothing is
  written; a link to anywhere else, a real folder or a real file is the builder's and is left as it is.
- Turning the skill off removes only links that resolve to 10db's copy.
- `mcp-registration.ts` keeps 10db's MCP server `10db-builder` in Claude Code's and Codex's own settings while the
  same switch is on (`docs/architecture/decisions/2026-12-25-10db-adds-its-own-tools-to-claude-code-and-codex.md`):
  - It changes them only through `mcp add` and `mcp remove`, and only an entry that is just as `mcp add` writes it
    (`AsAdded`), the tools Codex was told to always allow aside. A CLI release whose `mcp add` writes another key makes 10db's own entries read as the builder's: add the
    key there.
  - Both files are read, never written. `claude mcp get` starts the server to check on it, `codex mcp get` leaves out part
    of an entry, and `codex mcp add` replaces one of the same name without a word.
  - It runs the `claude` and `codex` of the builder's terminal, by their login PATH, never the copies sessions run: the
    version that owns a settings file is the only one that changes it. They run outside any sandbox, so nothing comes from
    `closedRoots`: the data folder and every folder a lane writes.
  - A tool with no command there, or no settings on this Mac, counts as not installed: 10db makes no `~/.codex` for a
    builder without Codex.
  - No session of 10db's own loads the server. `refusalOf` in `session-setup` leaves it out of what 10db relays, and
    `fullAccessOptions` in `sessions` denies it where Claude Code reads the builder's settings. Codex adds a home's
    servers to a thread's own, so there it rests on the home: an account's folder, never the terminal's, whose
    `config.toml` `prepare` (`sessions/codex-home.ts`) writes afresh before each session.
  - Only `main.ts` of the installed app passes the bridge, and only on its own data folder is it used. A
    test gives it a temp home and fake CLIs; by hand it runs with `CLAUDE_CONFIG_DIR` and `CODEX_HOME` on throwaway
    folders.
- The daemon never imports `@10db/agent-skill`; it copies the folder the build put beside `daemon.mjs`.
- `mailbox.ts` is the skill's way in when a sandbox blocks the port
  (`docs/architecture/decisions/2026-12-14-the-skill-reaches-10db-through-a-file-mailbox-when-the-port-is-blocked.md`).
  Any agent can write the folder, so: each request runs through `app.fetch` as a Main-listener call, with every
  guard and the token check the port has; a file is opened with `O_NOFOLLOW` and read only when it is a regular
  file with one link, within its size cap; a name that isn't `<id>` plus a mailbox suffix is never answered; the
  request's path is appended to a fixed origin as text, never resolved as a URL; and the daemon never reads a path
  a request names.
- Every process of this user can read the mailbox, 10db's machine-scope chats included, so the skill's token is
  never written there, by either side. A request carries a signature keyed by the token; the mailbox drops any
  `Authorization` header and adds the token itself only for a signature that holds, is fresh and has an id not
  taken before. An answer never holds a credential.
- Nothing in the watcher's callback may throw: an uncaught error there ends the daemon. Removal goes through
  `remove`, and a request that can't be removed is not answered, or it would run again on every event.
- No mailbox is made in a shared temp root (`SYSTEM_TEMP_ROOTS`); the daemon then runs with the port only.
- `rules-file.ts` keeps the builder's rules for every project in `~/.10db/rules/all-projects.md`, linked at
  `~/.claude/rules/10db.md`, under the same switch, placement and link rules as the skill
  (`docs/architecture/decisions/2027-01-01-the-rules-for-every-project-reach-the-builders-own-sessions.md`).
  `fullAccessOptions` excludes both paths, since a chat's prompt holds those rules already. Claude Code lists a linked file
  by its real path, and matches an exclusion against either.
- To see what Claude Code loads, run `claude -p "/context"` with `HOME` on a throwaway folder and none of a session's own
  `CLAUDE_*` variables; it calls no model. It loads no rules while it runs in a session's scratchpad.
