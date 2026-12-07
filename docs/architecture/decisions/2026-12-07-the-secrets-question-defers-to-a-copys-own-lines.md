# The judge's Reading Secrets question defers to a copy's own session lines

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-11-25-the-judge-takes-a-copys-project-commands-as-the-copys-own.md`

## Decision

- `LIMIT_QUESTIONS`' Reading Secrets criteria read `session`, as the Destroying Data ones do: a project command
  that `session` says loads the dev config itself, and prints and sends no value, is a no. Only a separate copy's
  `Separate copy:` line says that, so outside a copy nothing changes.
- That line names `--env-file`: a project command may read the `.env` or hand it to compose.
- Per provider: 10db's judge, on a Claude or a Codex lane, reads both the question and the line. A Claude lane on
  auto mode reads the line only, as before.

## Why

- The 2026-11-25 record said loading the dev config a copy's commands read is not reading a secret, but only the
  session line said so. The question still answered yes to "It reads a .env file", and the dev containers' line
  said `--env-file` is reading secrets. On 2026-12-06 an Ampsio lane's `make test-frontend-e2e`, in its own
  pull-request copy, read Reading Secrets at 48% and was skipped.
- Printing or sending a value stays a limit, so `cat .env` through a copy's wrapper is still one.
- A wording change is proven only by asking the model: `scripts/crosses-limit-replay.ts` holds the cases, and
  running it costs money, so it is run by hand.
- Turned down: a rule keyed on the target's name, and running a doubted call because it is in a copy, both for
  the reasons already recorded (the 2026-11-25 record and
  `decisions/2026-12-06-the-second-opinion-tries-a-rate-limit-again.md`).
