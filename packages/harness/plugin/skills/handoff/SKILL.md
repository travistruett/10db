---
name: handoff
description: Use when 10db asks you to hand off. Not for finishing a step, a checkpoint or a blocked step.
---

# Handoff

A fresh session continues your work from what you write. Make it able to start in one
step.

1. Finish the logical step you are in: get the tests passing and commit with
   `mcp__10db__commit`. Don't start anything new.
2. Call `mcp__10db__write_handoff` with all six parts:
   - **objective:** the task, its acceptance criteria and the non-goals;
   - **progress:** what is done, what is not, and the single next concrete action. List
     every piece of work left under not done;
   - **code state:** a summary of anything uncommitted (10db adds files and commits
     from git itself);
   - **reasoning:** decisions, trade-offs and approaches you rejected, with why;
   - **validation:** checks you ran, their results and any environment problems;
   - **continuity:** blockers, pending questions, background jobs, and anything the next
     session must know that isn't in the code.

   You may add a seventh, optional part, **orientation:** up to 12 repo-relative paths the next
   session should read first, as `files`, each with a `path` and a line on `why`.

3. Be specific: name files, functions and commands. "Continue the work" is not a next
   action; "Add the 409 case to `answerInbox` in `src/api/app.ts` and its test" is.
4. After the handoff is recorded, end your turn; 10db starts the next session.

10db asks when your context or your account is running out, or in a tool's answer that says
to write the handoff. Don't hand off unasked: 10db may refuse it and record nothing. Keep
working, end your turn when the step is done, or call `mcp__10db__wait_on_prerequisite` or
`mcp__10db__report_blocked` when it can't go on.
