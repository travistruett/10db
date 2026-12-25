# apps/daemon/src/lsof

How the daemon runs `lsof` and reads what it prints. Every reader of lsof output goes through this module; none runs
`lsof` or splits its output by hand. The one run outside it is `delivery/processes-in.ts`, which counts an exit 1
with output as an answer and every other status as unknown; it reads the output here.

- `runLsof(args, { timeoutMs, maxBuffer?, signal?, partial })` runs `/usr/sbin/lsof` (never `lsof` from `PATH`) with
  `LC_ALL=C` and SIGKILL on a timeout. A timeout, an output past `maxBuffer`, a missing binary or a run with no exit
  status rejects with `LsofUnreadableError`; an aborted `signal` rejects with the abort error unchanged.
- `partial` says what a numeric exit status with output means. `PartialOutput.Accept`: the output counts (lsof exits 1
  when a pid it was named is gone and still lists the others). `PartialOutput.OnlyEmpty`: only exit 1 with nothing
  printed counts, as "nothing matched"; any other output is a partial view and is unreadable. The lane browser's
  port reads use `OnlyEmpty` because a partial listing must refuse, never pass (`lane-browser/AGENTS.md`).
- `lsofRecords(output, schema)` splits `-F` output into records at each `p` line and gives the caller's zod schema
  `{ <field id>: <values in order> }` (`lsofOne`, `lsofList`, `LsofPid`, `LsofListenAddress` build it). A name (`n`) comes
  unescaped: under `LC_ALL=C` lsof prints each byte of a non-ASCII name as `\xNN`. A schema is a
  non-strict object, so field ids it does not ask for are dropped. Empty output is no records; text before the first
  `p` line, a bad pid or a missing required field throws `LsofUnreadableError` naming the record and field ids, never
  the values lsof printed.
- Every caller already turns a throw into its safe answer (a refusal, no names, nothing found, a log line); a new
  reader keeps that, and never answers an empty or partial result for output it could not read.
