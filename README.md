<p align="center">
  <img src="apps/desktop/app-icon.svg" width="96" height="96" alt="10db" />
</p>

<h1 align="center">10db</h1>

<p align="center">For product engineers who still love the work.</p>

<p align="center">
  <a href="https://10db.app/download"><strong>Download for Mac</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="docs/security.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://scorecard.dev/viewer/?uri=github.com/travistruett/10db"><img src="https://api.scorecard.dev/projects/github.com/travistruett/10db/badge" alt="OpenSSF Scorecard" /></a>
</p>

10db is a Mac app that runs Claude Code and Codex for you, the way a careful product engineer would. You
describe the goal. 10db plans it into tasks, runs each one in its own sandboxed copy of your repository, reviews
and tests the work, and delivers it as commits or a pull request. It brings you only the calls that are yours
to make, in one inbox on your Mac or phone.

It is for people who would rather build more of the product than babysit ten terminals, without giving up
control of what ships.

> **Early.** 10db is built by one person and changes daily. It has been building itself since its third week:
> 655 of its first 1,181 merged pull requests were shipped by 10db. Builds are macOS only.

## What you get

- **Your own plan.** 10db runs on a Claude subscription, an Anthropic API key, Amazon Bedrock or a ChatGPT
  plan with Codex, and resells nothing. Each project picks whose plan pays. At a usage limit, work moves to a
  backup account, and moves back when the limit resets.
- **The right amount of process.** A small, fast decision model sizes each task as Light, Standard, Careful
  or Critical. The size picks the steps (plan, plan review, build, review, browser QA), the models and the
  review rounds from your playbook. Migrations, auth and security work are never sized below Careful.
- **Lanes that don't step on each other.** Each task runs in its own git worktree inside the macOS kernel
  sandbox: it reads only its project, writes only its copy, and has no push and no credentials. A session
  hands off to a fresh one before its context fills.
- **Pull requests that wait on CI.** A batch of work lands as one pull request, and your checks decide. A red
  check gets a fix task on the same pull request.
- **Questions go to whoever should answer them.** A routing table names who answers product, business,
  design and engineering questions. They get a plain-language Slack message, and their answer is recorded as
  a decision. Only the task that asked waits.
- **Radar.** Scheduled research on your stack, your dependencies and agentic coding practice, checked against
  your repository. Each finding ends at a button: make a task, keep it as a principle, or say why not.
- **UI Workbench.** Finish a UI with the agents, live. Click an element on your running app, say what's
  wrong, and the agent gets the component, its file and line, and a crop.
- **Knowledge.** Principles and decisions, scoped to all projects, one project or one area, and briefed into
  every session automatically. A question that's already decided isn't asked twice.
- **Evals.** 10db reads the evals in your repository, shows each suite against its bar for every model, and
  finds the AI features that have no eval yet.

## Install

You need:

- a Mac with Apple Silicon, on macOS 15 or later;
- an account to run on: a Claude subscription you're signed in to with Claude Code (`claude /login`), or a
  ChatGPT plan, an Anthropic API key or Bedrock, added in Settings › Accounts. 10db downloads and pins its own
  copies of Claude Code and Codex, checked against recorded checksums.

**[Download 10db for Mac](https://10db.app/download)**, open it and drag 10db to Applications. It is signed and
notarized by Apple, and offers you each new release with an Update button.

To follow `main` instead, with [`gh`](https://cli.github.com) signed in (`gh auth login`):

```bash
git clone https://github.com/travistruett/10db && cd 10db && make install-app
```

GitHub builds the app, so nothing compiles on your Mac. `make install-app` installs the newest finished build of
`main` into `/Applications` and backs up your database first.

| When                                 | Run                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| Install or update 10db from main     | quit 10db (⌘Q), then `make install-app`, then open 10db                              |
| Something's wrong with the new build | quit 10db, then `make rollback-app` (it prints the matching database backup command) |

Installed this way, 10db follows `main`: when a newer build is ready, an Update button appears at the top right.
Settings › Updates can have 10db install updates by itself instead, when nothing is mid-session.
These builds are not notarized, so install them only this way: Gatekeeper refuses a copy opened from a download. Backups,
rollback and the self-update are covered in [Install and update](docs/install.md).

## First run

1. **Add a project.** Point 10db at a git repository on your Mac. It runs on your Claude plan to start with;
   add other accounts in Settings › Accounts.
2. **Describe a goal.** New Goal opens a planning session where you and an agent shape it into tasks, each
   with how it will be proven done.
3. **Start Ready Tasks.** 10db sizes each task, runs it in its own lane, and delivers the work.
4. **Answer the Inbox.** Plans to approve, questions, and the changes you asked to see. Everything else keeps
   moving.

A new project commits on the branch you have checked out. To get one pull request per batch instead, choose
**One pull request per batch** for the project; see [Deliver through pull requests](docs/delivery.md).

## Why

I was running eight Claude Code sessions in iTerm. The agents wrote good code, and I spent my day managing
them: restarting sessions that ran out of context, relaying product questions through Slack, reading every diff
to find the one migration that mattered, and taking screenshots so the team could see what shipped.

I've built product for sixteen years, twelve of them as a technical founder. Most of that job was never the
code. It was knowing what to research, who should make which call, which changes deserved a close look, and
making sure people saw what shipped. 10db is those habits written down as software, so the judgement stays
yours and the relaying doesn't.

## Security

10db assumes any agent might be steered by something it read, so nothing an agent can influence runs outside a
sandbox. Every agent command, every check before shipping and every repository tool server runs in the macOS
kernel sandbox: it reads only its project and toolchains, writes only its checkout and its own temporary folder,
gets no credentials, and reaches only the project's allowed hosts. Agents can't touch `.git`, push or merge.
How it works, how it is tested and what it doesn't cover: [docs/security.md](docs/security.md). To report a
vulnerability, see [SECURITY.md](SECURITY.md).

## Documentation

- [Install and update](docs/install.md): backups, rollback and the self-update.
- [Accounts](docs/accounts.md): plans, keys, backup accounts and usage limits.
- [Deliver through pull requests](docs/delivery.md): branches, the gate, and what happens when a task fails.
- [Security model](docs/security.md)
- [Slack](docs/slack-app.md): routing questions to the people who answer them.
- [Use 10db from Claude Code, Codex or another MCP client](docs/builder-mcp.md)
- [Review links for people without the app](docs/review-guest-mode.md)
- [Restore from a backup](docs/restoring-10db-from-a-backup.md) and
  [move a project to another Mac](docs/moving-a-project-to-another-mac.md)
- [The design](docs/architecture/) and
  [architecture decisions](docs/architecture/decisions/)

## Contributing

10db is early and moves fast, so small, focused fixes are the most likely to land. Open an issue before you
start on a feature.

- Set up a new Mac with the checklist in [CONTRIBUTING.md](CONTRIBUTING.md#set-up), then see
  [Develop 10db](docs/development.md) to run the app from a checkout.
- [AGENTS.md](AGENTS.md) holds the working rules for people, Claude Code and Codex alike.

## License

Apache-2.0. See [LICENSE](LICENSE).

Model benchmark data in 10db comes from [Artificial Analysis](https://artificialanalysis.ai), fetched to your
machine with your own key, and is not covered by this license. See
[Accounts](docs/accounts.md#model-data-from-artificial-analysis).
