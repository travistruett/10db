# Task 2: the facts

Read the index's Brief and Global Constraints first. Size: Core (git reads behind a recovery rule). Depends on
task 1. Implements spec §4's Hold details, "Row 3's proof".

**Files:** new `apps/daemon/src/runner/gate-facts.ts`; `git/git.ts` (`lastCommitOf`, with a row in
`git/trust.test.ts` and a case in `git.test.ts`); `packages/db/src/store/evidence.ts` (`projectGateVerdicts`, read
only, no migration).

**Implements:** `gateFacts(deps, input: GateFactsInput): Promise<GateFacts>`.

**Design:**

- Named files: the folder's uncommitted paths and the paths committed since the run started, less the run's own and
  secret files, as named in the output and failing steps' logs.
- Owner per file: `foreignOwner`.
- Writer passed: the latest commit on HEAD touching the path maps to runs by gate evidence `commitShas` or a lane
  landing's message; one whose newest gate passed, with every commit since its own or this run's.
- Seen elsewhere: another task's failed gate in the project within the hour with the same infrastructure
  signature, or exit 124 on the same command for a timeout.
- `fixBlocked`: `unownedFixAreas` of the named files meets `heldAreas`.

**Tests:** none beyond task 1's table and task 3's real-git test.
