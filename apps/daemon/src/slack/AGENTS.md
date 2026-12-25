# apps/daemon/src/slack

- `slack/` is the only module that calls Slack: `createSlackClient` takes an injected `fetch`, token reader and
  `Clock`, reads parse with zod, and a `SlackError` names the method and a code, never the token. A client belongs
  to one workspace (`stakeholders/slack-clients.ts` makes one per signed-in team). Reads are GETs and
  writes JSON POSTs. `stakeholders/` holds the pure texts and rules around it (compose, escape, scan, read a reply,
  read a conversation); neither module ever sees the token outside `slack/client.ts`.
  A file upload is the exception to JSON writes: `files.getUploadURLExternal` takes query arguments, its bytes go
  to the returned address with no token, and one `files.completeUploadExternal` posts every file as one message.
- `TENDB_SLACK=off` keeps a daemon from reading the Slack bot tokens (the daemon's Keychain service, one
  account per workspace, `slack-bot:<teamId>`, `slackBotAccount`) and from calling Slack (`daemon/options-from-env.ts`; `DaemonOptions.slack` is off unless
  given, so an in-process harness never reaches Slack). Only the installed app's daemon messages people; the e2e
  web server, the live acceptance daemon, `scripts/dev.sh` (as a default, so `TENDB_SLACK=on pnpm dev:window` turns
  it on for one run) and every daemon test that spawns the entry set it, and
  `tests/repo/src/benchmarks-off.test.ts` checks they do. A new launcher of a throwaway daemon sets it too. With
  Slack off, the start's Keychain tidy pass leaves every `slack-bot:*` item alone: no workspace was read to judge it.

## Pictures posted to Slack

- `delivery/slack-picture-post.ts` (`createSlackPicturePost`, made once in `daemon/start.ts`) posts pictures to the
  project's Slack channel: a pass's when its pull request exists and its URL is not yet in
  `slack-pictures-posted.<projectId>`, and a finished task's (`announceTask`, from the pictures service's
  `onAfterCapture`, which fires on the task's stored picture verdict) when its newest after picture's id (an
  unsettled one counts) is not the task's mark there. What it posts comes from the verdict
  (`delivery/pr-pictures.ts`; `decisions/2026-11-30-destinations-post-a-tasks-stored-picture-verdict.md`). Linear's
  `ended` comment and the pass pull request's Pictures section read `picturePlan`, `pictureNotes` and `noteLines`: a
  changed route's composites or its before and after, an after-only route's after, a line for the routes that looked
  the same or never settled; a route whose story replayed whole is its one `.gif` whatever its verdict, and one
  whose story stopped says "Steps on `/x`: step N failed: <fixed sentence>" and keeps its PNG. Slack's task and pass
  posts read `slackPlan`, which keeps a changed route's before and after beside its GIF, sends every route's pair
  before any GIF, never half a pair, and names what did not fit
  (`decisions/2026-12-12-slack-shows-a-changed-pages-before-and-after-beside-its-story.md`). A task with only a line
  to say posts it as text. Posts are detached (`void`, own
  catch, the client's own timeouts), one in flight per pass or task, and a failure folds into one Inbox item per
  pass or task (`pictures-to-slack:<id>`). A pass retries at its next push; a task's `retryTasks` runs at start-up,
  when Settings › Sharing is saved and every 15 minutes, and `catchUp` posts tasks done within `MISSED_AFTER_MS`. The
  setting (`slack-sharing.<projectId>`, `stakeholders/slack-sharing.ts`) is cleared of its channel by
  `rebindProjectSlack`; the posted marks are written by no one else. A task posts only when it is Done and its
  after (and its Done time) is at or after the setting's `enabledAt`, set when the switch goes on and cleared when it
  goes off. A setting with none posts no tasks until saved again. Recheck the same team, channel, enable
  time and eligible evidence before joining, requesting upload slots, sending bytes, completing the upload
  and posting text, including after a Keychain wait. A sharing change cancels the remaining writes.
  An issue or description edit during delivery rebuilds the post once if the destination, task run
  and evidence are still current. Another edit leaves a retry item.
  If a new after arrives while a skip note is being posted, check again when that post finishes. A post's words are `delivery/slack-picture-text.ts`
  over `delivery/slack-task-facts.ts`, which reads only rows 10db keeps (the task's Linear link, its runs, review
  rounds, gate evidence, commits and pull request), never git or the network
  (`decisions/2026-11-26-a-slack-pictures-post-links-its-issue-and-says-how-it-went.md`).
