# A task's chat suggests its acceptance criteria

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-12-22-a-task-is-asked-about-at-the-foot-of-its-drawer.md`, whose chat could offer the
  drawer's actions and nothing else

## Decision

- **New Task no longer insists on criteria.** Only the window may leave them out. An agent that files a task, through
  the skill, 10db's tools or a Linear import, still has to write them: it has just been told what the task is for.
- **A task made without them is asked about at once.** Its drawer opens on Chat and sends "Suggest acceptance
  criteria". Nothing else asks by itself: any other task with none has a Suggest Some button.
- **The agent reads the code first, then suggests up to six.** `suggest_criteria` writes nothing. Its result is a list
  under the answer, and in the Brief, with a checkbox on each line and its words editable in place. Only what the
  builder adds is saved.
- **It may ask one question, about what the code can't settle.** An answer brings the whole list again, and a line the
  builder unticked stays unticked.
- **Auto-start leaves a task that still owes its criteria** (`criteriaOwed`), and its card says so. Start runs it all the
  same. A task accepted from a lane's proposal, a goal's task and a follow-up a step files may have none either and
  are still started: an agent that knew what the task is for wrote them.

## Per provider

The same on a Claude plan, Bedrock, an API key and a ChatGPT plan: the tool and the prompt are the chat's, which every
agent gets. An account that is signed out, at its limit or without a model for a chat says so in the chat, and the
question is kept.

## Why

- The criteria are what the build works towards and what its reviewer checks, so they decide the result more than
  anything else the builder writes. A form that refuses to save without them gets one vague line.
- A blank field is hard to fill and a list is easy to correct. Most of what a good criterion needs (the names on the
  screen, the limits, the empty state) is already in the code.
- The question runs on the builder's account. It is asked unprompted only where the builder has just said they have
  no criteria, under a line in the form that says 10db will suggest some.
- Turned down: a wizard (one question per step for what is usually one correction), saving the suggestions straight to
  the task (criteria nobody read are worse than none), and asking for every task that has none (it spends the account on
  tasks nobody is looking at).
