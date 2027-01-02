.PHONY: setup gate check check-changed precheck rust-check deny github-settings shard-weights live-acceptance eval eval-interviews install-app rollback-app

TAURI_DIR := apps/desktop/src-tauri
# install-app takes REF from the make command line only; a REF exported by the shell is ignored.
INSTALL_REF := $(if $(filter command line,$(origin REF)),$(REF),main)

## setup: install the pinned tools and dependencies; safe to rerun. INSTALL_RUST=yes|no answers the Rust question.
setup:
	@bash scripts/setup.sh

## gate: every check; prints one summary line.
gate:
	@bash scripts/gate.sh

## check: fast focused check on changed files.
check:
	@bash scripts/check.sh

## check-changed: format, lint and type check (`vp check`), tests and drift of the packages the diff touches and their dependents; 10db runs it after each implement step, and a lane's gate command before the push. A contributor runs it before a push; CI is the gate.
check-changed:
	@bash scripts/heavy-slot.sh node scripts/check-changed.mjs

## precheck: format of the changed files, one `vp check` (lint and type check, whole repo), drift of the changed packages, knip, and tests/repo for a change outside the packages or to a file they read; no other tests, Rust checks or e2e, never the gate. Over every package where it cannot place a file.
precheck:
	@bash scripts/heavy-slot.sh --priority-only node scripts/check-changed.mjs --precheck

## rust-check: fmt, clippy (pedantic, warnings are errors) and tests for the Tauri shell.
rust-check:
	pnpm --filter @10db/desktop sidecar
	cd $(TAURI_DIR) && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test

## live-acceptance: manual §1.3 run on real Claude Code (subscription only; never CI).
live-acceptance:
	@bash scripts/live-acceptance.sh

## eval: replay the lane-pipeline eval set at RIGOR=light|standard|careful|critical, twice per case, and write
## its report. AGENT=fake spends nothing; CASES=a,b picks cases; SAVE_BASELINE=1 keeps it as the rigor's baseline.
## A real run spends usage on the default Claude account; never CI.
eval:
	@bash scripts/eval.sh

## eval-interviews: grade one step of Knowledge's interviews at STEP=find|ask|draft and write its result for the Evals
## page. Real calls on OPENROUTER_API_KEY, else on the signed-in Claude plan; EVAL_MODELS=a,b picks models; never CI.
eval-interviews:
	@NODE_USE_ENV_PROXY=1 pnpm --filter @10db/daemon exec tsx scripts/eval-interviews.ts --step=$(STEP)

## deny: cargo-deny advisories, licences, bans and sources for the Tauri crate.
deny:
	cargo deny --manifest-path $(TAURI_DIR)/Cargo.toml --config deny.toml check

## github-settings: apply .github/rulesets and the repo settings to GitHub. Needs admin rights;
## run by hand once the repository exists, never in CI.
github-settings:
	node scripts/github-settings.mjs

## shard-weights: rewrite tests/repo/src/shard-weights.ts from the newest three green runs on main
## that left every test shard's timings. Needs gh signed in; run by hand and commit the result.
shard-weights:
	node scripts/shard-weights.mjs

## install-app: install 10db as GitHub built it from REF (default main); quit 10db first. Never
## builds on this Mac; backs up the database and keeps the current app zipped in 10db-previous.
install-app:
	@bash scripts/release/install-app.sh "$(INSTALL_REF)"

## rollback-app: swap in the app kept in 10db-previous (run twice to toggle); prints the database restore command.
rollback-app:
	@bash scripts/release/rollback-app.sh
