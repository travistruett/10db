# Architecture records

- `NN-*.md`: numbered sections. Each opens with Status (Draft | Locked), Scope and Summary. A
  Locked section changes only through a new decision that says what it supersedes.
- [`05-knowledge.md`](05-knowledge.md): decisions and principles, the context pack, capture and the Knowledge view, as
  built; the other sections are `01` to `04`.
- `decisions/`: one file per decision, `YYYY-MM-DD-<slug>.md`; its README gives the format.
  `decisions.md` is the numbered log, closed at 133: never edit or renumber a row, and cite one by
  number.
- `db-storage.md`: what each table and migration in `packages/db` holds, by feature; the rules
  for changing the schema stay in `packages/db/AGENTS.md`.
- `handoff-band-trial.md`: when a lane hands off (the token band, its checkpoints, by role), what the note carries
  and the trial that picks the band.
- `adding-a-harness.md`: the steps to add an agent harness or an account kind.
- `open-questions.md`: questions with no answer yet, each with who or what can answer it.
- `proposals/`: changes under discussion. `reviews/`: review reports.

The design is these files and `decisions/`. Specs, plans and research are working documents kept in the builder's
notes (`~/Agents/notes/10db/`), not in the repository.
