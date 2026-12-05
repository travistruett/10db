# Each lane session and slotted gate gets a share of the Mac's cores

- **Date:** 2026-12-04

## Decision

A lane session and a gate step that holds a gate slot get a **core budget**:
`max(1, floor(cores / max(1, busy lanes + gate slot limit)))` (`coreShare`,
`apps/daemon/src/sandbox/core-budget.ts`). A lane parked or waiting on a card is not busy.

- The budget rides on the sandbox's env as `TENDB_CORE_BUDGET`, `VITEST_MAX_WORKERS`,
  `PYTEST_XDIST_AUTO_NUM_WORKERS`, `GOMAXPROCS`, `CARGO_BUILD_JOBS` and `RUST_TEST_THREADS`. A lane's
  also reaches its env file and Codex's shell env. The lane brief names it in one line
  (`coreBudgetRule`) for steps that can run tests or builds, and says which flag to pass where no
  variable reaches the runner (Jest, Playwright, `make -j`).
- A lower number wins, variable by variable: one already in the env the session or gate was given, or a
  literal in the project's own gate command, Vitest or Vite config, `package.json` or
  `.cargo/config.toml` (`projectCeilings`). A project that turns file parallelism off keeps one Vitest
  worker.
- `MAKEFLAGS` is not set.
- A lane's budget is fixed when its session starts. A gate's is read once it holds its slot.
- Only slotted gates (task, ship, turn check) get one. Installs, generators, app starts and live evals
  do not. With no sandbox there is none.

## Why

10db set no limit on worker processes, so parallel lanes multiplied each project's own count: four
lanes each starting a worker per core is four times the machine.

An environment variable and a line in the brief reach every provider, since neither depends on which
agent runs. A gate runs no provider.

The project scan exists because `VITEST_MAX_WORKERS` overrides both a config file and `--maxWorkers`:
without it a suite set to run one file at a time would run in parallel and could fail its gate. The scan
reads literals only, so a computed count is not seen, and any literal lowers the budget, one in a comment
or a CI-only branch included. It reads files a lane can write, so it follows no link and only numbers
leave it.

`make` runs one job unless told otherwise, so setting `-jN` could only raise concurrency and break a
Makefile that has to run serially. `PYTEST_ADDOPTS` was turned down because it breaks a project without
pytest-xdist. The budget's names were not added to the inherited env allowlist, which would change what
a project's env passes through and which names an eval run reserves.

A running session's env can't be changed for the commands it already holds, so a lane that started while
the Mac was quiet keeps its larger share. Dividing by the lane cap instead would be steadier and would
leave an idle Mac mostly unused.

## Measured

On the 10-core Mac with Vitest 5.0.5, a six-file suite set to `maxWorkers: 8`, each file holding its fork
for 500 ms:

| Run                                         | Forks at once | Wall time |
| ------------------------------------------- | ------------- | --------- |
| No budget                                   | 6             | 0.61 s    |
| `VITEST_MAX_WORKERS=2`                      | 2             | 1.75 s    |
| `VITEST_MAX_WORKERS=2` and `--maxWorkers=8` | 2             | 1.83 s    |

With 4 lanes and 1 gate slot busy the share is 2, so 4 lanes start at most 8 Vitest workers where each
used to start up to 9 (36 in all). The load and worker counts with 4 real lanes busy were not measured:
a lane can't start that load. The daemon logs `gave a sandbox its core budget` with the budget, busy
lanes, gate slots and load average each time it gives one out, which is where they show. pytest-xdist
was not run: no pytest is installed here.
