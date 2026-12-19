# apps/daemon/src/session-setup

- `session-setup/` finds what comes along into a session (Settings › Trust): the project's `AGENTS.md`,
  `CLAUDE.md` and `.claude/rules/*.md` and the builder's `~/.claude/CLAUDE.md` as one instructions text
  (`readInstructions`), with what it left out and why (`leftOutNote`: one line per item, the reasons the
  builder would expect, `isExpectedReason`, folded into one line that names those items; the brief's
  `loadedLine` gives only their count, so no path is named twice). It reads checkout files only through
  `readCheckoutFile` or `readRepoConfigFileIn` (`sessions`), opened by `openInRoot`, never by following a link;
  `readRepoConfigFile` is for the builder's own files only, which may be a link, but never into ground a lane
  can write.
- It reads them as Claude Code does: block HTML comments are dropped (`stripBlockComments`; not inside a code
  fence, not one that opens mid-line), a rule's frontmatter is never inlined, and a rule whose `paths:` globs
  overlap none of the task's area globs (`scope`, by `globsOverlap`) is left out with `OUT_OF_SCOPE_REASON`.
  A task with no known area, and every caller but the runner, passes `scope: null`, which loads every rule.
  Because 10db inlines them, a lane's env sets `CLAUDE_CODE_DISABLE_CLAUDE_MDS`
  (`sessions/claude-query-options.ts`), so an unsandboxed lane, which loads `project` settings, does not
  load CLAUDE.md and the rules a second time.
- A chat's instructions expand `@path` imports as Claude Code does (`imports.ts`; `readChatInstructions`); a lane's,
  reviewer's, Radar's and reporter's pass no `imports` and stay byte-identical. One judge, `importRefusal`, takes the
  chat's own `FileAccessContext` (a Full access relay's is the judging-only `ShapePrepared.importAccess`), so an import
  reads what the chat's Read would and never a secret, a protected file or a toolchain secret; only the builder's
  `~/.claude/**.md` is read whatever else is closed. A file in lane-writable ground imports only from inside its own
  checkout, a repo file only from inside its project, and a link into lane-writable ground is left out. Depth is
  `IMPORT_MAX_DEPTH`, each real file once per text, and each target counts against the prompt's size cap. What is
  left out becomes one `(10db left out @path: why)` line. Trust's list shows files without their imports.
- The builder's own MCP servers (`your-mcp-*.ts`): `readYourMcpConfig` reads `~/.claude.json`, `~/.codex/config.toml`
  and the enabled plugins' servers; `yourMcpConfigHash` is what an approval covers (secret-named env values and
  URLs with userinfo are masked); `planYourMcp` and `yourMcpForSession` plan one session's servers from the
  switches, approvals and login env; `yourMcpServerDtos` is Settings' list. A server that would run lane-written
  code is left out with a reason (`sandbox/your-mcp-launch.ts`). No secret value leaves this folder for a DTO.
- `planYourMcp` also says whether claude.ai connectors come along (`connectorsOn`): only while the Your MCP servers
  switch is on. A server with an `oauth` block is passed on to Claude as the entry declares it
  (`yourMcpForSession`); no token is read here or anywhere
  (`docs/architecture/decisions/2026-11-14-mcp-sign-ins-stay-in-each-agents-own-store.md`).
- A remote `config.toml` server's `oauth.client_id`, `oauth.callback_port`, `oauth.callback_url`, `scopes` and
  `oauth_resource` are read into its Codex extras and reach Codex lanes, the takeover and the Codex sign-in
  (`codexYourServers`); each is hashed into the approval only when set, so older approvals keep their hash. Every
  other key of its `oauth` table (`client_secret`, `token_endpoint_auth_method`, `authorization_server_issuer`, …)
  is recorded by name only in `unused`, never by value: a lane could read a secret handed to Codex. The DTO's
  `codexUnused` is what Settings names as unused by Codex: those names, or a Claude entry's
  `authServerMetadataUrl` and `xaa`, which Codex has no key for outside its enterprise `ema_auth`.
- A plugin's server has two names. 10db's, `plugin_<plugin>_<server>` (`yourMcpName`), is what MCP Servers, Codex and
  tool names use. A Claude session registers it as Claude Code does, `plugin:<plugin>:<server>`
  (`claudePluginServerName`, carried as `claudeName`), because Claude Code files an MCP sign-in under
  `<registered name>|<sha256 of type, url and headers>`: under any other name the builder's own sign-in is not
  found and the server reads `needs-auth`. Its tools are `mcp__plugin_<plugin>_<server>__*` either way.
- A project can switch one builder item off in Settings › Trust (skills, plugins) or Settings › MCP Servers (servers,
  connectors; `TrustSwitches.skills`, `plugins`, `mcpServers`, `connectors`, keyed by skill folder name, plugin id, server key and the connector name Claude reports); every
  item is on unless switched off. A switched-off item is left out with `SWITCHED_OFF_REASON` (a server: `MCP_SWITCHED_OFF_REASON`), and `leftOutNote`
  folds each kind into one line, `- turned off in Settings › Trust: a, b`. An item off in its own source (a
  plugin disabled in Claude Code) still drops without a line.
- `findBuilderSkills` keeps a switched-off skill's name taken: a later folder of the same name, or one that folds
  to it, is left out as switched off too, so turning `~/.claude/skills/x` off never loads `~/.agents/skills/x`.
- A kind names one of the builder's skills as `yours:<folder>` (`BuilderSkillName`), and a step names it only
  where its session loaded it. Claude has it in the setup's `yours` plugin; Codex is briefed with its text
  (`inlineBuilderSkill`). The Trust switches win over the kind, and `kindSkillsLeftOut` says what was left out.
  Without the lane sandbox no builder skill loads.
- `readInstalledPlugins` lists the plugins Claude Code installed and then those it synced from claude.ai
  (`~/.claude/plugins/synced/<plugin>`, id `<manifest name>@claude.ai`), so Trust can switch each off; a lane
  and Plan set `syncClaudeAiPlugins: false` and get the synced ones from 10db's setup dir instead.
- A lane's and Plan's skills are listed by name only where they are a plugin's or synced from claude.ai
  (Claude Code's `skillOverrides`, inline, so the builder's own Claude Code is untouched): `setupSkillOverrides`
  decides the synced skills and carries the builder's own overrides (all but `on`, a bare name also as
  `yours:<name>`), and `createSetupDir` adds each kept plugin's skills, the input's listing winning. The
  harness's, the project's and the builder's own skills keep their descriptions. Codex has no name-only form
  (`docs/architecture/decisions/2026-11-30-sessions-list-plugin-and-synced-skills-by-name.md`).
- Connectors are known only to the Claude session, so `planYourMcp` returns `connectorsOff` and
  `sessions/claude-session.ts` names the turned-off ones the account has in its note. Codex and Bedrock or API
  key accounts have no connectors; the switch is stored and does nothing there. `connectorsOff` also holds the
  names Claude Code has off for the project's checkout (`projects.<path>.disabledMcpServers` in
  `~/.claude.json`); an MCP Servers switch wins over that list
  (`docs/architecture/decisions/2026-12-10-a-connector-off-in-claude-code-stays-off.md`). A session that takes
  connectors passes `claudeConnectorsOff`.
- A checkout whose `.claude/settings.json` sets `disableClaudeAiConnectors: true` gets no connectors, whatever
  the switches say: `sessions/claude-session.ts` reads it (`repoTurnsConnectorsOff`) and says so in its note, and
  Settings gets `connectorsOffByRepo`. Only the Linear reporter passes `claudeConnectorsDespiteRepo`
  (`docs/architecture/decisions/2026-12-10-a-repo-that-turns-connectors-off-is-obeyed.md`).
