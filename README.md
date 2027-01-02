<p align="center">
  <img src="apps/desktop/app-icon.svg" width="96" height="96" alt="" />
</p>

<h1 align="center">10db</h1>

<p align="center"><strong>The control plane for modern product engineering.</strong></p>

<p align="center">
  <a href="https://10db.app/download"><strong>Download for Mac</strong></a> ·
  <a href="https://10db.app">Website</a> ·
  <a href="#documentation">Docs</a> ·
  <a href="docs/security.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="https://github.com/travistruett/10db/releases/latest"><img src="https://img.shields.io/github/v/release/travistruett/10db?label=release" alt="Latest release" /></a>
  <a href="https://github.com/travistruett/10db/actions/workflows/ci.yml"><img src="https://github.com/travistruett/10db/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/travistruett/10db" alt="Apache-2.0 license" /></a>
</p>

<p align="center">
  <img src="docs/inbox.png" width="900" alt="10db's Inbox: an agent asks how long refund keys should be kept, with two answers and the recommended one marked" />
</p>

10db is a Mac app that runs AI coding agents on your own repositories. You describe a goal. 10db plans it into
tasks, builds each one in its own sandboxed copy, reviews and tests the work, and delivers commits or a pull
request. Only the decisions that are yours reach you, in one inbox. Your phone does all of it too: chat with an
agent, plan, file tasks and answer.

It is free and open source, and runs on what you already have: a Claude or ChatGPT plan, OpenRouter, Amazon Bedrock
or an API key. It is harness agnostic: each project picks its agent, Claude Code or Codex today.

> **Early.** One person builds 10db, and it changes daily. It also builds itself: more than half of its first
> 1,795 merged pull requests came from 10db.

## Install

**[Download 10db for Mac](https://10db.app/download)**, open it and drag 10db to Applications. It is signed and
notarized by Apple, and shows an Update button when there is a new release.

You need macOS 15 or later on Apple silicon, and one account to run on: a Claude plan, a ChatGPT plan, an
Anthropic API key, Amazon Bedrock or OpenRouter. For a Claude plan, sign in to Claude Code first
(`claude /login`). To open pull requests, 10db also needs [`gh`](https://cli.github.com), signed in.

To follow the newest build of `main` instead, see [Install and update](docs/install.md).

## How it works

1. **Add a project.** Point 10db at a git repository on your Mac.
2. **Describe a goal.** An agent helps you shape it into tasks, each with how it will be proven done.
3. **Start.** Each task gets the steps its risk calls for: a plan, the build, reviews, a check in a real browser.
4. **Answer the Inbox.** Plans to approve, questions, and changes you asked to see. Everything else keeps moving.

A new project opens pull requests when `gh` is signed in and the repository is on GitHub. Otherwise it commits to
your branch. **Delivery** in its settings changes that ([how delivery works](docs/delivery.md)).

## What you get

- **Process sized to the risk.** A copy fix just gets built. A migration gets a plan, a stronger model and two
  reviews. You set the playbook.
- **Agents that stay out of each other's way.** Each task has its own git worktree and sandbox, with no push and
  no keys.
- **Pull requests that get finished.** When a check goes red, 10db fixes it on the same pull request.
- **Questions for the right person.** Product, design and business questions go to whoever you name, in Slack.
  Only the task that asked waits.
- **UI Workbench.** Click what's wrong in your running app, and the agent gets the component, its file and line.
  Or send a review link to someone who doesn't have 10db.
- **Knowledge.** Decisions and principles are kept and briefed into every session, so agents start with what's
  settled. A rule holds for one part of a project, the whole project, or every project you have.
- **Radar.** Scheduled research on your stack and on agentic coding, checked against your repository.
- **Evals.** 10db runs the evals in your repository against their bars, and finds the AI features that have none.
- **Backup accounts.** Near a usage limit, work can move to another account, and back when the limit resets.

## Security

10db assumes any agent might be steered by something it read. Agents' commands and your project's checks run in the
macOS kernel sandbox: they see the project and its tools, hold no credentials, and reach only the hosts you
allow. A task's agent can't push or merge. Some things run outside that sandbox behind other limits, such as the
test browser and tool servers of your own. [The security model](docs/security.md) says which, how it is tested and
what it doesn't cover.

10db has no server of its own, and sends your code only to the model providers and services you connect.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Why

I was running eight Claude Code sessions in iTerm. The agents wrote good code, and I spent my day managing them:
restarting sessions that ran out of context, relaying questions through Slack, and reading every diff to find the
one migration that mattered.

I've built product for sixteen years, twelve of them as a technical founder. Most of that job was never the code.
It was knowing what to research, who should make which call, and which changes deserved a close look. 10db is those
habits written down as software, so the judgement stays yours and the relaying doesn't.

— [Travis](https://github.com/travistruett)

## Documentation

- **Set up:** [install and update](docs/install.md), [accounts](docs/accounts.md),
  [pull requests](docs/delivery.md)
- **Work with others:** [Slack](docs/slack-app.md), [review links](docs/review-guest-mode.md)
- **Connect:** [use 10db from Claude Code, Codex or another MCP client](docs/builder-mcp.md)
- **Look after it:** [restore a backup](docs/restoring-10db-from-a-backup.md),
  [move a project to another Mac](docs/moving-a-project-to-another-mac.md)
- **Understand it:** [security model](docs/security.md), [design](docs/architecture/),
  [decisions](docs/architecture/decisions/)

## Contributing

Small, focused fixes are the most likely to land. Open an issue before you start on a feature.
[CONTRIBUTING.md](CONTRIBUTING.md#set-up) has the setup, [Develop 10db](docs/development.md) runs the app from a checkout,
and [AGENTS.md](AGENTS.md) holds the working rules, the same ones for people and agents.

Anyone can open a pull request. [@travistruett](https://github.com/travistruett) reviews them and decides what gets
merged.

## License

[Apache-2.0](LICENSE). Model benchmark data comes from [Artificial Analysis](https://artificialanalysis.ai), is
fetched to your Mac with your own key, and is
[not covered by this license](docs/accounts.md#model-data-from-artificial-analysis).
