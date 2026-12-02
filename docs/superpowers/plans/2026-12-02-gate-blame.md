# Gate blame: a gate failure is charged to whoever caused it

Size: Core (recovery and delivery). Stage 2 of `docs/superpowers/specs/2026-12-02-a-card-names-its-cause-design.md`
(its Brief, §4 with its Hold details, §8 row 2). Five cards on one track. The decision is
`docs/architecture/decisions/2026-12-02-a-gate-failure-is-charged-to-whoever-caused-it.md`. Status: built.

## Brief

**What changes for you.** A gate that fails on files your run didn't write costs it no attempt: it waits, and
says on whom. It is charged at once when the evidence says it broke them (their writer's gate passed after writing
them, and nobody wrote since). Files nobody owns get one fix task for the project, which later runs failing the
same way join. A crashing gate (a dropped database connection, a dead type checker) or a timeout reruns once for
free; a run that times out twice on its own is charged. A ship gate never raises Out of Moves for "outside twice"
on another task's files or a crash. A separate copy's batch gets the fix task instead of a card, and a Workbench
pass whose close fails on its pages' files sends those pages the failure to fix.

**What could go wrong, and how we'd know.** A run blamed wrongly: each hold posts a notice naming its reason, and
Activity shows the gate evidence behind it. A hold that never ends: every hold ends when its owner stops, its fix
task lands, or a file it names changes, and a cancel or shutdown ends it as before.

**Calls you might disagree with.** A red base at a lane gate stays the run's own (only the pull request watch
handles a red base). A crash or timeout reruns once even when its output names the run's own files, since a
dropped connection fails whatever was running. A pass whose close fails sends the failing lines to the signed-off
pages it names, which reopen in new runs; you press Close Pass again once they are Ready. A commit made outside
the commit tool has no known writer, so the evidence rule can't charge for it.

**Needed from you.** Nothing.

## Global constraints

- `gateBlame` is pure: it reads resolved facts only. Git and database reads live in `runner/gate-facts.ts`.
- `CAN_SETTLE` is unchanged: a queued, held or verifying run is never an owner, so two held runs can't hold each
  other.
- No migration and no new table: history comes from gate evidence rows (`projectGateVerdicts`).
- A hold uses no attempt and leaves the run Verifying; a stop ends it as the built hold does.

## Provider parity

The gate, git reads, holds and notices are 10db's own daemon work. A Claude plan, Claude through Bedrock or an
API key, and a ChatGPT/Codex plan behave the same.

## Interfaces

- `gateBlame(facts: GateFacts): GateBlame` in `delivery/gate-blame.ts`; `GateBlame` is `own | foreign | unowned |
  base | infra`.
- `infraLineOf(tail): InfraLine | null` and `infraSignature(line, command)` in `delivery/gate-infra-lines.ts`.
- `gateFacts(deps, input: GateFactsInput): Promise<GateFacts>` in `runner/gate-facts.ts`.
- `gateFailureAction({ blame, reran, signature, fix })` in `delivery/gate-failure-action.ts`, with actions
  `rerun | hold | unowned_fix | infra_rerun | fix | out_of_moves`.
- `fileUnownedFix`, `waitForUnownedFix`, `unownedFixAreas` in `delivery/unowned-fix.ts`.
- `Git.lastCommitOf(repo, path)`.

## State table: the hold

| Event while held                              | What happens                                                    |
| --------------------------------------------- | --------------------------------------------------------------- |
| Owner lands, its gate passed, nobody wrote since | Gate reruns; row 3 charges this run                          |
| Owner cancelled, failed, queued, held or verifying | No owner left: gate reruns, table read afresh              |
| Owner restarted or retried                    | Still an owner: hold continues                                  |
| Owner commits the held path again             | Hold ends, gate reruns                                          |
| Fix task done                                 | Gate reruns                                                     |
| Fix task cancelled or failed                  | Held until a named file changes; no second task                 |
| Fix task would need an area the run claims    | Not held: the run's own (row 4)                                 |
| Run cancelled                                 | `cancelNow`                                                     |
| Shutdown                                      | Stays Verifying; recovery reruns the gate                       |

## Tasks

1. [Pure core](2026-12-02-gate-blame/task-1.md): `gateBlame` and the infrastructure lines.
2. [Facts](2026-12-02-gate-blame/task-2.md): `gateFacts`, `lastCommitOf`, evidence reads, the owner's notice.
3. [Lane-gate hold](2026-12-02-gate-blame/task-3.md): `holdGate` in the runner, the unowned fix task, Gate waits.
4. [Ship gates](2026-12-02-gate-blame/task-4.md): `shipBlame` and `gateFailureAction` by blame.
5. [Copy and pass batches get the fix task](2026-12-02-gate-blame/task-5.md).
