# Activity shows what agents did, and takes back a project's settings

- **Date:** 2026-12-25

## Decision

An action an agent runs over the API (`decisions/2026-12-25-agents-reach-every-action-but-four-groups.md`) leaves one
line in Activity once it has gone through: what the agent did, in the words the table's entry gives as `did`, what that
touched by name, and the tool the agent says it runs in. A read, a refusal and a dry run leave none. A call was a dry
run when its action takes one and the answer says so; the request's word is not enough, since a route that takes none
drops it and makes the change.

- **Quiet actions.** An entry of the actions table marked `quiet` leaves no line, for one of two reasons. The action
  leaves its own that names the agent: an answered card, a held task, an undone line, and a project's settings. Or it
  keeps nothing and changes nothing the builder would see later: reading a folder, a suggestion, checking a sign-in,
  fetching a list again, opening something in an editor. One that keeps what it found is told.
- **A project's settings.** The line gives each changed field by its label in Settings, the old value and the new, both
  read in the write that makes the change, so another writer's value is never told as the agent's. Its
  Undo puts back those fields alone, and only while each still holds what the agent set; otherwise it changes nothing and
  names the ones that changed since. Each such line stands alone: folding two would leave one Undo for both. A patch that
  splits an area has no Undo, since the split renamed the area in open tasks too. An agent may undo only what it could
  have set back itself, so it can't undo its way to an account billed by use or out of a hold.
- **Nothing else has an Undo here.** What an agent removes for good asks first instead.
- **The tool is a claim.** The skill and the builder's MCP bridge send `x-10db-client` (`claude-code`, `codex` or
  `other`) from the environment or the MCP client's name. Nothing checks it and nothing is allowed by it, so a row says
  "says it is".
- **Agents** is a filter beside Decided For You: agents' changes, and the Inbox cards they answered for the builder. A
  notice's `decision.by` gains `agent`; an agent has no rule, so Ask Me Next Time and the rules' figures leave it out.
- One tool's changes of one kind within a minute, in one project, fold into one row that keeps what each touched. A row
  that spans tasks opens none of them. Every other notice still folds within ten minutes, a task at a time.

An agent's `decision` has a shape of its own, so `PROTOCOL_VERSION` goes to 23. Nothing is migrated: it lives in a
notice's stored JSON.

It works the same on every kind of account: the line is about the call, not the model behind it.

## Why

- Agents may now change almost anything, so the builder needs one place to see what they did without watching them.
- A settings change is the one that is easy to miss and easy to put back. An Undo that overwrote what the builder set
  since would lose their work, so it refuses.
- Turned down: a table of its own for agents' actions. Activity already pages, searches, folds and undoes.
- Turned down: leaving out task and run actions because the Board and the task's own history show them. They show the
  change and not that an agent made it. Folding keeps the filter readable.
- A line that fails to post is logged and the change stands: the agent's answer must not say a change failed when it went
  through.
