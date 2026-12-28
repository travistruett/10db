# apps/daemon/src/attachments

A task's attached files: the reference documents the builder hands a task, which every lane and review session on
it reads read-only at `.10db/attachments/<name>` in its copy.

- `POST /tasks/:taskId/attachments?name=` takes the file as the raw body (`receive.ts`). It streams to a `.part` in
  the task's files directory, hashed and counted as it goes (`conversation/kept-stream.ts`), never read whole by
  the route; the route has its own entry in `api/app.ts`'s `limitBody`, which reads only the declared length, since
  Hono's `bodyLimit` buffers an undeclared body. Over 100 MB the copy stops and nothing is kept.
- What a file is comes from its bytes (`conversation/file-kind.ts`): text, PDF, PNG, JPEG, WebP, .docx or .pptx.
  Anything else is refused with the reason, because 10db can't check it for secrets. A file's name always ends
  in an extension its bytes agree with, as Claude's Read goes by it.
- One secret check (`secret-check.ts`): the outbound scan's key-shaped patterns (`SECRET_PATTERN_NAMES` without
  `credential_assignment` and `credential_flag`), line by line, yielding between chunks. Text is scanned as it
  is; PDF and Office text comes from `extractText`'s worker. A refusal names the pattern and line, never the match, and leaves no row,
  no file and no `.part`. Plan's dropped text files pass the same check (`shape/service.ts`).
- One store: the file is kept as `<data dir>/tasks/<id>/files/<sha256><ext>`, the directory and the
  `settleKept` rename a task's pasted pictures use (`conversation/kept-file.ts`). A task holds a file once per
  hash (a second attach answers the first row) and each under a name of its own (`stem-2.ext` on a clash).
- Lanes (`materialize.ts`): the runner places the task's files before it reads what the copy holds and builds the
  brief. Each is cloned (`COPYFILE_FICLONE`) beside its place, made 0444 and renamed in, beside a `.gitignore` of
  `*` that ignores itself and every file, so git status, `git add -A` and commits pass them by. A file already
  there with the same size and hash is left; a different one holding the name (another task's, in a copy a batch
  shares) is never touched or deleted, and this one takes the next free name. A lane writes its copy and the
  daemon runs outside the sandbox, so placing never writes through a link the copy holds: `.10db` and
  `.10db/attachments` must each be a folder of its own (`lstat`), or placing is refused
  (`AttachmentsPathTakenError`); the `.gitignore` is written beside its place and renamed in, which replaces a
  link without touching its target; a link holding a file's name counts as another file; and a file is read
  for its hash with `O_NOFOLLOW`. The folder is checked and then written, not held open, so a lane that swaps
  it for a link between the two is not caught. A failure is logged and said in the
  brief (`briefing/attachments-text.ts`, which takes each file's path and imports nothing from here), and the
  session still starts. One prompt and one path serve Claude and Codex: the copy is readable in both sandboxes
  with no grant. A task in Your folder places them in the builder's own checkout, ignored the same way. Files reach
  a lane when a session starts; one attached while a session runs waits for the next. `get_context` only reads (`placedAttachments`):
  nothing a lane can call writes its copy, since the lane can swap a folder for a link while the daemon writes.
- Links (`links.ts`): a file or folder in the builder's home that 10db never copies; only its path is kept
  (`task_links`). `addTaskLink` refuses, saying why, a path outside the home or the home itself, one under
  Downloads, Desktop or Documents (macOS keeps them from the daemon), one that is gone, one that is or holds a
  protected read, and one in the project's repository that leads out of it (a session can swap a folder there for a
  link). An agent links only what is in the repository; it gives a task any other file as an attached copy. `linksForSession` gives the runner the links for the brief and a Read rule per path, as written
  and resolved, which go into the lane's sandbox rules for Claude and Codex alike; a link that is gone, or can no
  longer be linked, opens nothing and the brief names it.
- Remove (`remove.ts`) takes the row off the task; Open (`openTaskAttachment`) runs `/usr/bin/open` on the kept
  file. A thumbnail (`thumbnail.ts`) is a 96 px PNG of a picture or a PDF's first page, made once by `/usr/bin/sips`
  on the first ask and kept by the file's hash in `files/thumbnails/`; when none can be made the route answers 404
  and the chip shows the kind's icon. `sips` writes to the user's real temp folder, so it fails inside a lane's
  sandbox: a thumbnail can't be checked from a lane.
- The task list's rows carry `attachmentCount` from one SQL count, so a card shows its paperclip without reading
  the files. `task.attachments_changed` tells the window to read a task's files again.
