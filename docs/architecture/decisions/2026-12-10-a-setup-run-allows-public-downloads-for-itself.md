# A setup run allows public downloads for itself, and keeps them only when the builder commits

- **Date:** 2026-12-10

## Decision

- **Run-only hosts.** A setup proof whose copy is refused hosts (`GateResult.blockedHosts`, read for every
  command of the copy) is retried, at most three rounds and only while a round adds a host. A host in a
  public-download family (`permissions/public-downloads.ts`) is allowed for the proof's copies in memory
  (`onboarding/run-hosts.ts`) and recorded as a run host with its family. A host no family covers goes to 10db's
  limits judge as the send-data-out question, once per round; a clear pass allows it for the run, and doubt or no
  judge leaves it refused. Nothing is written to `permission_rules` and the run never waits on the builder.
- **Origin's base decides a family.** A family with a `needsFile` is offered only when origin's base (the local
  base for a project with no origin) holds one of its files, so a project that never uses npm is not given npm's
  registry because a lane's file asked for it.
- **Keep on Commit.** A proved run lists its run hosts; Commit with `keepHosts` (the default) writes each as a
  project rule with source `setup` (`permission_rules.source`), so tasks and checks get them. A failed run's
  failure offers Allow and Set Up Again, which writes the hosts as builder rules and starts the next run.
- **An unchanged proof.** A proof whose draft equals the base's file ends committed with no Commit click, so it keeps only the public download families it used (source `setup`, skipping tombstones): the setup the builder already has needed them, and the family's file is on origin's base. A host the judge cleared is never kept without a click: the Commit card's checkbox for a changed run, and a Keep button on the unchanged run's proof (`keepJudgedHosts`), which writes only the judged hosts as `setup` rules.
- **A refused step goes to its button.** A failed step that was refused hosts fails without a repair session, which cannot open a host the sandbox keeps shut; only hosts the project could be given are offered, and a family's host whose ecosystem the base doesn't use is never sent to the judge.
- **Tombstones.** Removing a host in Settings records it (`network-hosts-removed:<projectId>`). No round and no
  keep allows it again; the builder allowing it by hand clears it.
- **Residual risk.** A download host is often an upload host too (npm, Docker Hub, GHCR, quay, RubyGems). During
  one setup run an injected agent with its own token could publish to an ecosystem the repository already uses.
  The reach lasts one run and only for an ecosystem the base's files already use.

## Why

Hard limits are about consequences. A download is not data sent out, and the sandbox holds no credentials to
publish with, so the builder asking for each one only slows the first run. Keeping them for lanes and gates is a
longer-lived reach, so it rides on the Commit the builder already presses.
