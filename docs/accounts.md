# Accounts

Every project runs on an account: who pays for its sessions. A fresh 10db has one, **Claude plan** (the default account), which is
the Claude Code login you already use (`claude /login`, in `CLAUDE_CONFIG_DIR` if your shell sets it).
10db records its email the first time a task runs, tells you in the inbox which email it recorded
("Claude plan runs as …"), and refuses any session that reports a different one.

Add and manage accounts in Settings › Accounts:

- **Add account** asks for a kind and a label (a metered account also takes a monthly cap). A second Claude
  subscription or a ChatGPT plan then has **Connect**, which signs it in through your browser into its own config
  directory. 10db checks the identity when the sign-in finishes (**Check Sign-In** checks it again), shows the
  email it found, and **Confirm** records it as the account's identity.
- A keyed account (an Anthropic API key, an OpenRouter key or Bedrock on a bearer token) takes its secret in a
  password field. The secret goes to your login Keychain, never to 10db's database, and the screen forgets it as
  soon as it is sent. After a check, an API-key or Bedrock account that reports an organization can **Require** it.
- Select an account to edit its label, caps and settings, or to archive it. The table shows each account's kind,
  recorded identity and this month's usage against its cap.

The same routes exist on the daemon's API (`/accounts`).

The inbox also asks you to confirm the email it found after a new subscription signs in. Pick a
project's account in Settings, Billing. Sessions on an account run under its own lane cap and usage limits; a
metered account stops starting sessions at its monthly cap until the next month or a raised cap.
`GET /accounts/<id>/usage?month=YYYY-MM` shows its tokens and dollars per project.

Settings, Accounts shows each paused account's reason, when it began and, for a usage limit or a cap,
when it ends. A refused or monthly-cap pause has a Resume button there (`POST /accounts/<id>/resume`), so
answering Later on a "sessions refused" card never leaves the account stuck; a usage-limit pause ends by
itself and offers none. `GET /accounts/pauses` lists them.

A project can move to another account in Settings, Billing, even with work in flight. A running session
finishes where it is, and each lane's next session runs on the new account, fresh from its latest handoff;
work that was neither committed nor handed off stays behind. When an account hits its usage limit, each
project with work on it gets an inbox card offering to continue on another account (a project whose work queues
during the pause gets it then, once), and once the limit resets 10db moves the project back by itself (a move you made by hand it asks about). Name a fallback account in Billing, and 10db moves a project with work in
flight there by itself: on a Claude subscription when it reaches 95% of a usage limit ("Hand off at" in
Billing changes that), after asking its running lanes to hand off; on any account at the limit itself. The fallback
must be ready to run, and a metered one needs a monthly cap, because nobody approves that spend.

## Model data from Artificial Analysis

10db can route each step on [Artificial Analysis](https://artificialanalysis.ai) benchmark scores, using your own free API key. Paste it in Settings › Sign-ins › Artificial Analysis; 10db keeps it in your login Keychain and syncs at once. Replace or remove it there too, and Sync Now fetches again; otherwise the sync runs daily. The data is fetched to your machine only, and is not covered by this repository's license. Source: Artificial Analysis (artificialanalysis.ai).
