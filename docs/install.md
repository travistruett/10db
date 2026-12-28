# Install and update 10db

You need macOS 15 or later on Apple Silicon. There are two ways to install 10db, and each updates from where it came:

- **[Download the latest release](https://10db.app/download)**, open it and drag 10db to Applications. It is signed
  and notarized, and needs nothing else.
- **Follow main**, from a checkout of this repository, with [`gh`](https://cli.github.com) signed in
  (`gh auth login`). GitHub Actions builds it, so nothing compiles on your Mac:

```bash
git clone https://github.com/travistruett/10db && cd 10db && make install-app
```

| When                                 | Run                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| Install or update 10db from main     | quit 10db (⌘Q), then `make install-app`, then open 10db                              |
| Something's wrong with the new build | quit 10db, then `make rollback-app` (it prints the matching database backup command) |

- GitHub builds it, so nothing compiles on your Mac. `make install-app` installs the newest commit of main
  that has a finished build, even when main's head is still building, and prints which commit that was and
  how many commits behind the head it is. Only when none of the last 100 commits has a finished build does it
  wait for the head's build (about 15 minutes) or start one. `make install-app REF=<branch or tag>`
  installs another ref. It needs `gh` signed in, and it refuses while 10db runs; it never quits 10db for you.
- A build of main is not notarized, so install it only this way: Gatekeeper refuses a copy opened from a download.
  Once builds are signed ([signing](signing.md)), 10db takes only builds its own Apple team signed, and macOS keeps
  its permissions and Keychain access across updates. The first signed build is a new app to macOS, so it asks for
  them once more. `make install-app REF=<branch>` still installs that branch's unsigned build, and says so.
- If macOS does not let an update replace the app, nothing changes and an Inbox card says so. Turn on 10db (or your
  terminal, for `make install-app`) in System Settings › Privacy & Security › App Management, then try again.
- The database is backed up first, to `~/Library/Application Support/10db-backup-<stamp>/10db.sqlite`; the stamp
  is the UTC time, such as `20261029T101500Z`. Each install keeps the newest 3 of the backups it made, plus the
  newest one of each day (UTC) for the last 7 days, and deletes the rest; a backup you named yourself (such as
  `10db-pre-<something>`) is never deleted. Settings › Capacity › Cleanup lists the ones it deleted and the space
  they took, once 10db has started again.
- The app it replaced is kept as one zip, `~/Library/Application Support/10db-previous/10db-<stamp>.zip`, with
  the same stamp. Nothing else is left in `/Applications`, so the Dock, Launchpad and Spotlight open the new
  app; the install warns about any other `10db.app.*` copy there, which the Dock icon may still open. Each
  install keeps only its newest zip; a zip you named yourself stays.
- An app installed from a release's DMG updates from the latest release, in the same way as below. It looks once an
  hour and needs neither `gh` nor a GitHub account.
- An app installed with `make install-app` follows main
  ([decision](architecture/decisions/2026-11-03-app-follows-main-by-itself.md),
  [the Update button](architecture/decisions/2026-12-08-an-update-waits-behind-a-button.md)). Each minute 10db
  checks main's head; when it is ahead of the commit the app runs, 10db fetches main's newest finished build while
  you work. An Update button then appears at the top right of the window, and nothing restarts until you press it.
  With Update 10db by itself on in Settings > Updates (off unless you turn it on; an install that updated by itself
  before the button came keeps it on), 10db installs without asking, once nothing is mid-session: no lane running,
  no gate, no batch being cut or shipped, no shaping turn under way (queued and waiting tasks carry on afterwards).
  To install, 10db quits, backs up the database, keeps the old app as above and opens the new one, so
  `make rollback-app` works the same. The top right then says which build it updated to.
  Pressing Update with work running pauses the factory: 10db starts no new step, session, gate or ship, lets what
  runs finish, then installs, and the lanes resume after the restart. Running steps get up to 10 minutes; then it
  installs over them, and they start again first after the restart. A running gate is never cut off. Install Now,
  pressed during the pause, installs over the running steps once any running gate finishes. With the switch on, an
  update that has waited past a limit (15 minutes unless you change it in Settings > Updates) pauses the factory the
  same way, and turning the switch off ends that pause. The button and Settings say what a waiting update waits for,
  and queued cards and `status` say the update holds new work.
  When a build or install fails, the app keeps running (or the previous app is put back), the lanes resume, the
  button comes back with the reason, and one card in the Inbox names the failing step. Settings > Updates says why
  an app won't update: a copy outside /Applications, a build with no repository, gh missing, signed out or offline,
  or a failed update.
- `make rollback-app` unzips that app into place and keeps the one it replaces as the zip, so running it again
  toggles back. It changes no data: it prints the commands that save the current database and restore the
  matching backup. It notes the commit it rolled back from in
  `~/Library/Application Support/10db/self-update/rolled-back-from`, so the self-update does not reinstall that
  build: the app stays rolled back until main has a newer finished build, or until you turn Update 10db by itself
  off and on in Settings.
