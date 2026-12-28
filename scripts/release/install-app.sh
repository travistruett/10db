#!/usr/bin/env bash
# Installs 10db as GitHub built it from a branch or tag, so this Mac never compiles the app.
#   install-app.sh [ref]    ref is a branch or tag, default main (`make install-app REF=<ref>`)
# It takes the signed-dmg artifact, or unsigned-dmg when the build was not signed, of the newest
# successful release-dry-run run for the newest commit of the ref (among its last 100) that has one, without waiting for the head's build when
# main has moved on; it prints that commit and how many commits behind the head it is. Only when
# none of them has a finished build does it wait for a run of the head already under way, or start
# one and wait for it; if that run ends cancelled (a newer push replaced it in the concurrency
# group: none of its jobs began and a newer run of the ref exists), it looks again, up to 3
# cancelled runs; any other cancelled run was stopped by hand, and fails. release-dry-run runs on every push to main as well as by hand (and keeps at
# most one build waiting per branch), so main's build is usually ready already; starting one is
# the fallback (another ref, or builds that failed). Then it checks the DMG against SHA256SUMS and its signature, backs up the database, zips the current app to
# 10db-previous/10db-<stamp>.zip beside the data directory, copies the new app in, clears its
# quarantine and registers it with Launch Services. Only then does it delete older zips and all
# but the newest 3 database backups and the newest of each day for the last 7 days. It refuses while
# 10db runs and never quits it.
# Exit 0: installed. Exit 1: refused or failed; the previous app is put back, and when it can't be,
# the last message says where it is. Exit 2: bad argument.
#
# 10db runs it in two halves to update itself (apps/daemon/src/self-update), each with absolute paths:
#   install-app.sh --stage <dir> [--running <sha>] [--skip <sha>] [--have <sha>] [--release | ref]
#                                        choose, fetch and check the build exactly as above, leave it in
#                                        <dir> with a copy of these scripts, and install nothing; 10db may
#                                        be running. With --running, a build of that very commit is not
#                                        fetched: the status says step "current". With --skip (the commit
#                                        make rollback-app replaced), nor is a build of that one: the
#                                        status says step "skipped". With --have (the commit already
#                                        staged in <dir>), a build of that one is not fetched again
#                                        and <dir> is left as it is: the status says step "have".
#                                        With --release it takes the DMG of the latest published release
#                                        of GH_REPO instead of a build of a ref, with curl and no gh, and
#                                        only for an installed app that is signed.
#   <dir>/scripts/release/install-app.sh --apply <dir> [--quit-first [--quit-pid <pid>]...] [--relaunch]
#                                        install that build. --quit-first asks the running 10db to
#                                        quit (as ⌘Q does, through its bundle id; a signal to the window
#                                        only when that request is refused) instead of refusing, and
#                                        installs nothing until every process of the app, and every
#                                        --quit-pid (the pids the daemon knows are the running 10db),
#                                        has exited, within TENDB_INSTALL_QUIT_SECONDS (90); if one has
#                                        not, the quit step fails and /Applications is untouched.
#                                        --relaunch opens the app again, the old one when the install
#                                        failed.
#                                        Once the installed app is signed, both halves take only a build
#                                        signed by the same Apple team, and fail at verify-signature
#                                        otherwise.
#   --status-file <file>                 either half writes {ok, mode, step, message, commit} there
#                                        when it ends, so 10db can say which step failed.
# 10db starts both halves with PATH=/usr/bin:/bin:/usr/sbin:/sbin and TENDB_INSTALL_GH set to the gh
# it resolved from its fixed install prefixes (unset with none installed, as --release allows), and GH_REPO set to the repository the app was built
# from (its build-info.json), so nothing here is looked up on the login PATH or in a checkout.
# The builder's MCP bridge (tendb-node builder-mcp.mjs) is not waited for when quitting.
set -euo pipefail

script_name=install-app.sh
# gh works out {owner}/{repo} from this checkout's origin (or GH_REPO), wherever make was run from.
cd "$(dirname "$0")/../.."
# shellcheck source=scripts/release/installed-app.sh
. scripts/release/installed-app.sh

# 10db's own update runs this with a fixed PATH and TENDB_INSTALL_GH, the gh the daemon resolved, so
# no gh is looked up on a PATH a lane could write to. Run by hand, it uses the builder's own gh.
gh() {
  if [ -n "${TENDB_INSTALL_GH:-}" ]; then "$TENDB_INSTALL_GH" "$@"; else command gh "$@"; fi
}

# Downloads a file of a published release of GH_REPO: $1 under its releases page, into $2. Anyone may read
# it, so it needs no gh and no account. -q leaves the builder's .curlrc out; a stalled download gives up.
release_file() {
  curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 30 --speed-limit 1024 --speed-time 60 \
    --output "$2" "https://github.com/$GH_REPO/releases/$1"
}

usage() {
  echo "usage: install-app.sh [branch-or-tag] (default main)" >&2
  echo "  A name of 7 to 40 hex characters is taken for a commit SHA and refused: GitHub builds only a branch or tag." >&2
  echo "  10db's own update: --stage <dir> [--running <sha>] [--skip <sha>] [--have <sha>] [--release | ref], or --apply <dir> [--quit-first [--quit-pid <pid>]...] [--relaunch]; --status-file <file>; absolute paths." >&2
  exit 2
}

# A branch or tag name, as `gh workflow run --ref` takes it. Anything that looks like a commit SHA
# is refused: GitHub dispatches a workflow only on a branch or tag.
valid_ref() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || return 1
  if [[ "$1" =~ ^[0-9a-f]{7,40}$ ]]; then return 1; fi
  case "$1" in
    *..* | *//* | */ | *.lock) return 1 ;;
  esac
}

stage_dir=""
apply_dir=""
status_file=""
running_commit=""
skip_commit=""
have_commit=""
quit_first=0
relaunch=0
release=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --stage) [ "$#" -ge 2 ] || usage; stage_dir="$2"; shift 2 ;;
    --apply) [ "$#" -ge 2 ] || usage; apply_dir="$2"; shift 2 ;;
    --status-file) [ "$#" -ge 2 ] || usage; status_file="$2"; shift 2 ;;
    --running) [ "$#" -ge 2 ] || usage; running_commit="$2"; shift 2 ;;
    --skip) [ "$#" -ge 2 ] || usage; skip_commit="$2"; shift 2 ;;
    --have) [ "$#" -ge 2 ] || usage; have_commit="$2"; shift 2 ;;
    --quit-first) quit_first=1; shift ;;
    --relaunch) relaunch=1; shift ;;
    --release) release=1; shift ;;
    --quit-pid)
      [ "$#" -ge 2 ] || usage
      # Not pid 1 or 0 (nothing to quit there, and kill -0 0 means this process group).
      [[ "$2" =~ ^[0-9]+$ ]] && [ "$2" -gt 1 ] || usage
      quit_pids="$quit_pids $2"
      shift 2 ;;
    *) break ;;
  esac
done
[ "$#" -le 1 ] || usage
ref="${1:-main}"
valid_ref "$ref" || usage
mode=install
[ -z "$stage_dir" ] || mode=stage
if [ -n "$apply_dir" ]; then
  [ -z "$stage_dir" ] && [ "$#" -eq 0 ] || usage
  mode=apply
fi
for path in "$stage_dir" "$apply_dir" "$status_file"; do
  case "$path" in "" | /*) ;; *) usage ;; esac
done
if [ "$mode" != apply ] && { [ "$quit_first" -eq 1 ] || [ "$relaunch" -eq 1 ]; }; then usage; fi
if [ -n "$quit_pids" ] && { [ "$mode" != apply ] || [ "$quit_first" -eq 0 ]; }; then usage; fi
if [ -n "$running_commit" ]; then
  [ "$mode" = stage ] && [[ "$running_commit" =~ ^[0-9a-f]{40}$ ]] || usage
fi
if [ -n "$skip_commit" ]; then
  [ "$mode" = stage ] && [[ "$skip_commit" =~ ^[0-9a-f]{40}$ ]] || usage
fi
if [ -n "$have_commit" ]; then
  [ "$mode" = stage ] && [[ "$have_commit" =~ ^[0-9a-f]{40}$ ]] || usage
fi

if [ "$release" -eq 1 ]; then [ "$mode" = stage ] && [ "$#" -eq 0 ] || usage; fi

workflow=release-dry-run.yml
artifact=""
poll_seconds="${TENDB_INSTALL_POLL_SECONDS:-20}"
# The build's own limit is 60 minutes (release-dry-run.yml), plus time queued for a macOS runner.
deadline_seconds="${TENDB_INSTALL_DEADLINE_SECONDS:-5400}"

# Staging runs beside a running 10db, and applying quits it; only a plain install refuses.
if [ "$mode" = install ]; then refuse_while_running; fi

work="$(mktemp -d "${TMPDIR:-/tmp}/10db-install.XXXXXX")"
mount="$(mktemp -d "${TMPDIR:-/tmp}/10db-install-mount.XXXXXX")"
gh_err="$work/gh.err"
mounted=0
stage_next="" # the new build, until it is whole and swapped into the stage folder
backup_dir=""
backup_done=0
previous_zip=""
zip_done=0
removing=0
copying=0
installed=0
backups_kept=3
backups_kept_days=7
head=""
run_id=""
sha=""
behind=0 # the commits the installed one trails the head of the ref by

detach_dmg() {
  hdiutil detach "$mount" -quiet && return 0
  hdiutil detach "$mount" -quiet -force && return 0
  return 1
}

json_escape() {
  printf '%s' "$1" | tr '\n\r\t' '   ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# What 10db reads to raise its card: whether this ended well, and if not at which step and why.
write_status() {
  [ -n "$status_file" ] || return 0
  local ok=false message="" partial="$status_file.partial"
  if [ "$1" -eq 0 ]; then
    ok=true
  else
    message="${last_failure:-$script_name stopped at step ${step:-unknown} (exit $1)}"
  fi
  printf '{"ok":%s,"mode":"%s","step":"%s","message":"%s","commit":"%s"}\n' \
    "$ok" "$mode" "$(json_escape "$step")" "$(json_escape "$message")" "$(json_escape "$head")" \
    > "$partial" && mv "$partial" "$status_file"
}

# Never aborts part way: each step runs whatever the one before it did, and a Ctrl-C while it runs
# is ignored. The previous app is unpacked from its zip only into an empty place, so it can't end
# up inside a partial copy; once it is back, its zip goes, leaving the earlier one.
cleanup() {
  local code=$?
  trap '' INT TERM HUP
  set +e
  write_status "$code"
  if [ "$mounted" -eq 1 ]; then detach_dmg > /dev/null 2>&1; fi
  rmdir "$mount" 2> /dev/null
  rm -rf "$work"
  if [ -n "$stage_next" ]; then rm -rf "$stage_next"; fi
  if [ -n "$backup_dir" ] && [ "$backup_done" -eq 0 ]; then rm -rf "$backup_dir"; fi
  if [ -n "$previous_zip" ]; then rm -f "$previous_zip.partial"; fi
  if [ "$installed" -eq 0 ]; then
    if [ "$copying" -eq 1 ] || [ "$removing" -eq 1 ]; then rm -rf "$app_path" 2> /dev/null; fi
    if [ "$removing" -eq 1 ]; then
      local bundle=""
      if [ ! -e "$app_path" ] && bundle="$(unpack_app "$previous_zip")" && move_unpacked "$bundle"; then
        rm -f "$previous_zip"
        clear_quarantine || echo "$script_name: com.apple.quarantine is still set inside $app_path" >&2
        register_app
        echo "$script_name: put the previous app back at $app_path" >&2
      else
        echo "$script_name: could not put the previous app back. It is kept in $previous_zip; once $app_path is out of the way, run: ditto -x -k \"$previous_zip\" \"$apps_dir\"" >&2
      fi
    elif [ "$zip_done" -eq 1 ]; then
      rm -f "$previous_zip"
    fi
  fi
  # The app was asked to quit, so it is started again: the new one, or the old one when this failed.
  if [ "$relaunch" -eq 1 ] && [ "$quit_attempted" -eq 1 ]; then
    open "$app_path" || echo "$script_name: could not start $app_path; open 10db yourself" >&2
  fi
  release_lock
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# The Apple team that signed the installed app; empty when it is not signed. A signature whose team
# can't be read stops the update rather than passing for none.
installed_team=""
if [ -e "$app_path/Contents/_CodeSignature" ]; then
  step=verify-signature
  installed_team="$(codesign --display --verbose=4 "$app_path" 2>&1 | sed -n 's/^TeamIdentifier=//p')" || true
  if [[ ! "$installed_team" =~ ^[A-Z0-9]{10}$ ]]; then
    [ "$mode" = install ] || fail "could not read which Apple team signed $app_path; install 10db again by hand"
    installed_team=""
  fi
fi
# An update never swaps a signed app for an unsigned one; the builder may, with make install-app.
only_signed=0
if [ "$mode" != install ] && [ -n "$installed_team" ]; then only_signed=1; fi

# Sets artifact to the DMG to take from run $1: the signed one, else the unsigned one where that is
# allowed. Returns 1 when the run holds neither; unsigned_seen says it held only one not allowed.
unsigned_seen=0
pick_artifact() {
  local names
  names="$(gh api "repos/{owner}/{repo}/actions/runs/$1/artifacts" \
    --jq '.artifacts[] | select(.expired | not) | .name | select(. == "signed-dmg" or . == "unsigned-dmg")' 2> "$gh_err")" \
    || fail "gh could not list what run $1 built: $(cat "$gh_err")"
  if grep -qx signed-dmg <<< "$names"; then artifact=signed-dmg; return 0; fi
  grep -qx unsigned-dmg <<< "$names" || return 1
  if [ "$only_signed" -eq 1 ]; then unsigned_seen=1; return 1; fi
  artifact=unsigned-dmg
}

# Fails unless the DMG is signed with a Developer ID certificate Apple issued, for an update to the
# installed app's team. The signature covers the whole image, the app inside included. The rule is
# Apple's own for Developer ID, so a certificate somebody made with the team's name does not pass.
verify_signature() {
  local rule='=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
  [ "$only_signed" -eq 0 ] || rule="$rule and certificate leaf[subject.OU] = \"$installed_team\""
  local signer="a Developer ID certificate from Apple"
  [ "$only_signed" -eq 0 ] || signer="Apple team $installed_team, which signed the installed 10db"
  codesign --verify --strict -R "$rule" "$dmg" 2> "$work/codesign.err" && return 0
  fail "$(basename "$dmg") is not signed by $signer: $(cat "$work/codesign.err")"
}

dispatched_runs() {
  gh run list --workflow "$workflow" --branch "$ref" --event workflow_dispatch --limit 20 \
    --json databaseId --jq '.[].databaseId'
}

started=$SECONDS
past_deadline() { [ $((SECONDS - started)) -ge "$deadline_seconds" ]; }

# release-dry-run's concurrency group cancels a run still waiting when a newer push or dispatch
# arrives on the same ref. A run waited on that ends cancelled is replaced by a newer one, so the
# whole search starts again (the newer run, or a build that finished meanwhile, turns up in it);
# a third cancelled run in a row is no longer a replacement, and stops it.
cancelled_runs=0
max_cancelled_runs=3
while :; do
  if [ "$mode" = apply ]; then
    # The build was chosen, downloaded and checked when it was staged; what is installed is what the
    # stage folder holds, not whatever main has become since.
    step=staged-build
    shopt -s nullglob
    dmgs=("$apply_dir"/*.dmg)
    sums="$apply_dir/SHA256SUMS"
    [ "${#dmgs[@]}" -eq 1 ] && [ -f "$sums" ] && [ -f "$apply_dir/commit" ] \
      || fail "$apply_dir holds no staged build (one DMG, SHA256SUMS and commit)"
    dmg="${dmgs[0]}"
    head="$(tr -d '[:space:]' < "$apply_dir/commit")"
    [[ "$head" =~ ^[0-9a-f]{40}$ ]] || fail "$apply_dir/commit holds '$head', not a commit SHA"
    sha="$head"
    run_id=staged
    break
  fi
  if [ "$release" -eq 1 ]; then
    # Its owner approved and published it, so there is no build to choose and no CI to ask about.
    ref="the latest release"
    # Nothing but the signature says who made a file anyone could have put there, so without one to
    # match there is no update.
    step=verify-signature
    [ "$only_signed" -eq 1 ] || fail "the installed 10db is not signed, so it can't tell whose release this is; download 10db again"
    step=find-release
    [[ "${GH_REPO:-}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*/[A-Za-z0-9._-]+$ ]] || fail "--release needs GH_REPO, the repository the app was built from"
    release_file latest/download/release.json "$work/release.json" 2> "$gh_err" \
      || fail "could not ask GitHub for the latest release: $(cat "$gh_err")"
    # GitHub answered, so what is wrong from here on is the release.
    step=find-commit
    release_field() { sed -nE "s/.*\"$1\": *\"([^\"]*)\".*/\1/p" "$work/release.json"; }
    tag="$(release_field tag)"
    valid_ref "$tag" || fail "the latest release names '$tag' as its tag"
    head="$(release_field commit)"
    [[ "$head" =~ ^[0-9a-f]{40}$ ]] || fail "the latest release names '$head' as its commit, not a commit SHA"
    sha="$head"
    run_id="$tag"
    break
  fi
  step=find-commit
  if ! sha="$(gh api "repos/{owner}/{repo}/commits/$ref" --jq .sha 2> "$gh_err")"; then
    grep -q 'No commit found' "$gh_err" && fail "GitHub has no branch or tag named $ref"
    fail "gh could not ask GitHub about $ref: $(cat "$gh_err"). Check gh auth status and the network."
  fi
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || fail "GitHub answered '$sha' for the head of $ref, not a commit SHA"

  # Main moves faster than a build takes, so the head's build is often still queued or running while
  # an older commit's has finished. The newest commit of the ref with a finished successful build and
  # a live artifact is installed; the head's build is waited for only when none of them has one.
  step=find-build
  commits_scanned=100
  if ! commits="$(gh api "repos/{owner}/{repo}/commits?sha=$ref&per_page=$commits_scanned" --jq '.[].sha' 2> "$gh_err")"; then
    fail "gh could not list the commits of $ref: $(cat "$gh_err")"
  fi
  if ! finished="$(gh run list --workflow "$workflow" --status success --limit "$commits_scanned" \
    --json databaseId,headSha --jq '.[] | "\(.databaseId) \(.headSha)"' 2> "$gh_err")"; then
    fail "gh could not list the finished builds: $(cat "$gh_err")"
  fi

  # The app updates itself only to a commit whose CI run finished green, so a staged build is never
  # one that main's own checks failed, were cancelled on or have not finished.
  ci_green=""
  if [ "$mode" = stage ]; then
    if ! ci_green="$(gh api "repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=$ref&event=push&status=success&per_page=100" \
      --jq '.workflow_runs[].head_sha' 2> "$gh_err")"; then
      fail "gh could not list the commits with green CI: $(cat "$gh_err")"
    fi
    # The head to follow is the newest commit with green CI: a build is waited for only for it.
    green_head=""
    while IFS= read -r commit; do
      if grep -qx "$commit" <<< "$ci_green"; then green_head="$commit"; break; fi
    done <<< "$commits"
    if [ -z "$green_head" ]; then
      if [ -n "$running_commit" ]; then
        # Nothing newer has green CI yet: the app stays as it is, with no failure to report.
        step=current
        echo "No recent commit of $ref has green CI; nothing was fetched."
        exit 0
      fi
      fail "no recent commit of $ref has green CI"
    fi
    # The running commit is the newest green one, or newer than it: nothing to stage, and nothing
    # is built or downloaded every minute for a commit that is not green.
    if [ -n "$running_commit" ]; then
      while IFS= read -r commit; do
        if [ "$commit" = "$running_commit" ] || [ "$commit" = "$green_head" ]; then
          if [ "$commit" = "$running_commit" ]; then
            step=current
            echo "The app runs ${running_commit:0:12}, the newest commit of $ref with green CI or newer; nothing was fetched."
            exit 0
          fi
          break
        fi
      done <<< "$commits"
    fi
    sha="$green_head"
  fi

  run_id=""
  built=""
  behind=0
  position=0
  while IFS= read -r commit; do
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || continue
    if [ "$mode" = stage ] && ! grep -qx "$commit" <<< "$ci_green"; then
      position=$((position + 1))
      continue
    fi
    for id in $(awk -v commit="$commit" '$2 == commit { print $1 }' <<< "$finished"); do
      [[ "$id" =~ ^[0-9]+$ ]] || continue
      if pick_artifact "$id"; then
        run_id="$id"
        built="$commit"
        behind="$position"
        break
      fi
      echo "The build of ${commit:0:12} in run $id has expired (GitHub keeps it for 7 days) or is not signed as the installed app is."
    done
    [ -z "$run_id" ] || break
    position=$((position + 1))
  done <<< "$commits"

  if [ -n "$run_id" ]; then
    if [ "$behind" -eq 0 ]; then
      echo "Using the build of $ref at ${built:0:12} from run $run_id."
    else
      echo "The build of the head of $ref (${sha:0:12}) has not finished; using the newest finished one, ${built:0:12} from run $run_id."
    fi
  elif [ "$unsigned_seen" -eq 1 ]; then
    # Another build would be no more signed than these: CI has no certificate.
    step=verify-signature
    fail "the newest builds of $ref are not signed, and the installed 10db takes only builds its own Apple team signed; docs/signing.md says how to store the certificate"
  else
    run_id="$(gh run list --workflow "$workflow" --commit "$sha" --limit 20 --json databaseId,status \
      --jq '[.[] | select(.status != "completed")][0].databaseId // empty')"
    [ -z "$run_id" ] || echo "A build of ${sha:0:12} is already under way in run $run_id; waiting for it."
  fi

  step=wait-for-build
  if [ -z "$run_id" ]; then
    # gh workflow run does not say which run it started, so the new run is the one that wasn't there before.
    before="$(dispatched_runs)"
    gh workflow run "$workflow" --ref "$ref"
    echo "Started a build of $ref on GitHub; the first build of a commit takes about 15 minutes."
    while [ -z "$run_id" ]; do
      for id in $(dispatched_runs); do
        if ! grep -qx "$id" <<< "$before"; then
          run_id="$id"
          break
        fi
      done
      if [ -z "$run_id" ]; then
        past_deadline && fail "the build GitHub was asked to start never appeared; see gh run list --workflow $workflow"
        sleep "$poll_seconds"
      fi
    done
  fi
  [[ "$run_id" =~ ^[0-9]+$ ]] || fail "GitHub answered '$run_id' for a run id"

  if [ -n "$built" ]; then
    # A finished, successful build chosen above.
    head="$built"
    break
  fi

  # A long wait meets the odd failed request (a 502, a dropped connection); only three in a row stop it.
  view_failures=0
  while :; do
    if view="$(gh run view "$run_id" --json status,conclusion,headSha --jq '.status, .conclusion, .headSha' 2> "$gh_err")"; then
      view_failures=0
      { read -r status; read -r conclusion; read -r head; } <<< "$view"
      [ "$status" != completed ] || break
    else
      view_failures=$((view_failures + 1))
      [ "$view_failures" -lt 3 ] || fail "gh could not report on run $run_id three times running: $(cat "$gh_err")"
    fi
    past_deadline && fail "run $run_id did not finish in $deadline_seconds seconds; follow it with gh run watch $run_id, then run this again"
    sleep "$poll_seconds"
  done
  if [ "$conclusion" = cancelled ]; then
    # cancel-in-progress is false, so the concurrency group only cancels a run still pending, which has
    # no job that began, and only for a newer run of the workflow on the ref (run ids grow with
    # creation). A run with a job that began was cancelled by hand, even with a newer run queued, and a
    # run with no newer one was too: the builder stopped this install. If gh cannot say whether a job
    # began, the newer run decides.
    started_jobs="$(gh run view "$run_id" --json jobs \
      --jq '[.jobs[] | select(.startedAt != null and (.startedAt | startswith("0001") | not))] | length' 2> "$gh_err" || true)"
    [[ "$started_jobs" =~ ^[0-9]+$ ]] || started_jobs=0
    if [ "$started_jobs" -eq 0 ]; then
      if ! ref_runs="$(gh run list --workflow "$workflow" --branch "$ref" --limit 20 --json databaseId \
        --jq '.[].databaseId' 2> "$gh_err")"; then
        fail "gh could not list the runs of $workflow on $ref: $(cat "$gh_err")"
      fi
      replaced=0
      for id in $ref_runs; do
        if [[ "$id" =~ ^[0-9]+$ ]] && [ "$id" -gt "$run_id" ]; then replaced=1; fi
      done
      if [ "$replaced" -eq 1 ]; then
        cancelled_runs=$((cancelled_runs + 1))
        if [ "$cancelled_runs" -lt "$max_cancelled_runs" ]; then
          echo "Run $run_id was cancelled, most likely replaced by a newer run of $ref; looking again."
          continue
        fi
      fi
    fi
  fi
  [ "$conclusion" = success ] || fail "run $run_id ended in $conclusion; read it with gh run view $run_id --log-failed"
  [[ "$head" =~ ^[0-9a-f]{40}$ ]] || fail "run $run_id reports '$head' as its commit"
  pick_artifact "$run_id" || fail "run $run_id finished with no DMG this 10db can install"
  # The build was of the head, or of a commit pushed after it (a dispatch builds the ref as it is then).
  behind=0
  position=0
  while IFS= read -r commit; do
    [ "$commit" != "$head" ] || { behind="$position"; break; }
    position=$((position + 1))
  done <<< "$commits"
  break
done

if [ "$mode" != apply ]; then
  # A build found or waited for may be of a commit whose CI is not green (a dispatch builds the ref's
  # head as it is then; a commit pushed since): it is never staged.
  if [ "$mode" = stage ] && [ "$release" -eq 0 ] && ! grep -qx "$head" <<< "$ci_green"; then
    step=current
    echo "The build of ${head:0:12} is not of a commit with green CI; nothing was fetched."
    if [ -n "$running_commit" ]; then exit 0; fi
    fail "the build of ${head:0:12} is not of a commit with green CI"
  fi
  if [ -n "$running_commit" ] && [ "$head" = "$running_commit" ]; then
    # Nothing newer has finished: the app already runs the newest finished build.
    step=current
    echo "The newest finished build of $ref, ${head:0:12}, is the one the app runs; nothing was fetched."
    exit 0
  fi
  if [ -n "$skip_commit" ] && [ "$head" = "$skip_commit" ]; then
    # The builder rolled back from this build: 10db waits for a newer one rather than fetch it again.
    step=skipped
    echo "The newest finished build of $ref, ${head:0:12}, is the one make rollback-app replaced; nothing was fetched."
    exit 0
  fi

  if [ -n "$have_commit" ] && [ "$head" = "$have_commit" ] && [ -f "$stage_dir/commit" ] \
    && [ "$(tr -d '[:space:]' < "$stage_dir/commit")" = "$have_commit" ]; then
    # The newest finished build is the one already staged in <dir>: keep it as it is.
    step=have
    echo "The newest finished build of $ref, ${head:0:12}, is already staged in $stage_dir; nothing was fetched."
    exit 0
  fi

  step=download
  # A download can fail on a passing network or GitHub error, and a failed update is not tried again
  # until main moves, so it is tried once more; a second failure says what gh or curl said.
  if [ "$release" -eq 1 ]; then
    artifact=release
    fetch() {
      mkdir -p "$work/artifact" && release_file "download/$tag/10db.dmg" "$work/artifact/10db.dmg" \
        && release_file "download/$tag/SHA256SUMS" "$work/artifact/SHA256SUMS"
    }
  else
    fetch() { gh run download "$run_id" --name "$artifact" --dir "$work/artifact"; }
  fi
  if ! fetch 2> "$gh_err"; then
    sleep "${TENDB_INSTALL_RETRY_SECONDS:-15}"
    rm -rf "$work/artifact"
    fetch 2> "$gh_err" || fail "could not download $run_id's $artifact from GitHub: $(cat "$gh_err")"
  fi

  shopt -s nullglob
  dmgs=("$work/artifact"/*.dmg)
  [ "${#dmgs[@]}" -eq 1 ] || fail "expected one DMG in run $run_id's $artifact, found ${#dmgs[@]}"
  dmg="${dmgs[0]}"
  sums="$work/artifact/SHA256SUMS"
  [ -f "$sums" ] || fail "run $run_id's $artifact has no SHA256SUMS"
fi
# SHA256SUMS comes from the same place as the DMG, so this catches a corrupt or truncated download, not
# a forged one. Against a forged one stand gh, which fetches the builder's own run over GitHub's
# authenticated API, and, once the installed app is signed and for every release, the signature below.
step=verify-checksum
expected="$(awk -v name="$(basename "$dmg")" '$2 == name || $2 == "*" name { print $1 }' "$sums")"
actual="$(shasum -a 256 "$dmg" | awk '{ print $1 }')"
[ -n "$expected" ] || fail "SHA256SUMS does not list $(basename "$dmg")"
[ "$expected" = "$actual" ] || fail "checksum mismatch for $(basename "$dmg"): SHA256SUMS says $expected, the download is $actual"

step=verify-signature
if [ "$only_signed" -eq 1 ] || codesign --display "$dmg" > /dev/null 2>&1; then
  verify_signature
elif [ -n "$installed_team" ]; then
  echo "$script_name: this build is not signed and replaces a signed 10db, so macOS will ask for its permissions again" >&2
fi

if [ "$mode" = stage ]; then
  step=stage
  # The new build is put together beside the folder and swapped in once whole, its commit written last
  # of all: a folder that names a commit holds all of it, and a build kept from an earlier stage (--have)
  # stays whole, and installable, whatever stops this copy (a full disk, the deadline's kill).
  stage_next="$stage_dir.next"
  rm -rf "$stage_next"
  mkdir -p "$stage_next/scripts/release" || fail "could not create $stage_next"
  # The app that is installed may be replaced while --apply runs, so the apply half runs from here.
  cp scripts/release/install-app.sh scripts/release/installed-app.sh "$stage_next/scripts/release/" \
    && cp "$dmg" "$stage_next/" && cp "$sums" "$stage_next/SHA256SUMS" \
    && printf '%s\n' "$head" > "$stage_next/commit" \
    || fail "could not copy the build into $stage_next"
  # Two renames in one filesystem: the kept build leaves whole, and comes back if the new one can't go in.
  replaced="$work/replaced"
  if [ -e "$stage_dir" ]; then mv "$stage_dir" "$replaced" || fail "could not move $stage_dir aside"; fi
  if ! mv "$stage_next" "$stage_dir"; then
    if [ -e "$replaced" ]; then mv "$replaced" "$stage_dir"; fi
    fail "could not move the build into $stage_dir"
  fi
  step=done
  echo "Staged the build of $ref at commit $head (from $run_id on GitHub) in $stage_dir."
  exit 0
fi

step=lock
take_lock
if [ "$quit_first" -eq 1 ]; then
  quit_app
else
  # 10db may have been opened while the build ran.
  refuse_while_running
fi
refuse_broken_app "make install-app again or make rollback-app"

stamp="$(new_stamp)"
[ ! -e "$(previous_zip_for "$stamp")" ] || fail "$(previous_zip_for "$stamp") already exists"
backup=""
step=backup-database
if [ -f "$db_file" ]; then
  backup="$(backup_file_for "$stamp")"
  case "$backup" in *"'"*) fail "the backup path holds a single quote, which sqlite3's .backup can't take: $backup" ;; esac
  mkdir "$(dirname "$backup")" || fail "could not create $(dirname "$backup")"
  backup_dir="$(dirname "$backup")"
  # SQLite's own backup API: a consistent copy that takes the write-ahead log into account.
  if ! sqlite3 "$db_file" ".backup '$backup'" || [ ! -s "$backup" ]; then
    fail "sqlite3 could not back up $db_file, so nothing was moved"
  fi
  backup_done=1
else
  echo "There is no database at $db_file yet, so there is nothing to back up."
fi

# 10db may have been opened during the backup.
refuse_while_running

step=zip-previous
if [ -e "$app_path" ]; then
  previous_zip="$(previous_zip_for "$stamp")"
  zip_app "$previous_zip" || fail "could not zip $app_path to $previous_zip and test the zip, so the app stays in place"
  zip_done=1
  # One rename out of Applications, so macOS refusing it (App Management, which guards a signed app)
  # leaves the app whole: the temp folder is on the volume Applications is on. The zip above is the
  # copy that is kept.
  step=replace-app
  removing=1
  if ! mv "$app_path" "$work/replaced.app" 2> "$work/mv.err"; then
    if [ -d "$app_path/Contents" ] && [ ! -e "$work/replaced.app" ]; then removing=0; fi
    fail "macOS did not let the update replace $app_path: $(cat "$work/mv.err"). Turn on 10db (or the terminal you ran this from) in System Settings › Privacy & Security › App Management, then try again"
  fi
  rm -rf "$work/replaced.app" || true
fi

step=install
# Set first: an attach that fails part way may still leave the image mounted.
mounted=1
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" > /dev/null
apps=("$mount"/*.app)
[ "${#apps[@]}" -eq 1 ] || fail "expected one app in the DMG, found ${#apps[@]}"
copying=1
ditto "${apps[0]}" "$app_path"
if detach_dmg; then
  mounted=0
else
  echo "$script_name: could not detach the DMG at $mount, even with -force; the app is installed. Eject it in Finder later." >&2
fi

# Safe to clear: the app is the builder's own CI build of a named commit, fetched through gh, or a
# release its own Apple team signed, and its DMG matched the SHA256SUMS above.
clear_quarantine || fail "com.apple.quarantine is still set inside $app_path"
installed=1
register_app

# The UTC stamp $2 days before the stamp $1, through BSD date on a Mac and GNU date elsewhere.
stamp_days_before() {
  local s="$1" epoch
  epoch="$(date -u -j -f %Y%m%dT%H%M%SZ "$s" +%s 2> /dev/null)" \
    || epoch="$(date -u -d "${s:0:8} ${s:9:2}:${s:11:2}:${s:13:2}" +%s)" || return 1
  epoch=$((epoch - $2 * 86400))
  date -u -r "$epoch" +%Y%m%dT%H%M%SZ 2> /dev/null || date -u -d "@$epoch" +%Y%m%dT%H%M%SZ
}

# Only backups these scripts made, 10db-backup-<UTC stamp>, newest first by that stamp; backups
# named by hand are never removed and don't count. It keeps the newest $backups_kept and, from the
# last $backups_kept_days days, counted from this install's stamp, the newest of each UTC day; this
# install's own backup always stays. When the cutoff can't be worked out, it keeps the recent ones by
# count alone.
# Each one removed is added to <data dir>/self-update/pruned-backups as "<KiB><tab><path>", the size
# empty when du can't say; 10db counts the list in Settings › Capacity › Cleanup at its next start
# and removes it (PRUNED_BACKUPS_FILE in apps/daemon/src/delivery/cleanup-report.ts).
prune_backups() {
  local prefix path name kib cutoff="" newest_first="" count=0 day="" newest_of_day removed=""
  local pruned_list="$data_dir/self-update/pruned-backups"
  prefix="$(dirname "$data_dir")/$(basename "$data_dir")-backup-"
  cutoff="$(stamp_days_before "$stamp" "$backups_kept_days")" && is_stamp "$cutoff" || cutoff="$stamp"
  for path in "$prefix"*; do
    [ -d "$path" ] && is_stamp "${path#"$prefix"}" || continue
    newest_first="$path"$'\n'"$newest_first"
  done
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    name="${path#"$prefix"}"
    count=$((count + 1))
    newest_of_day=0
    if [ "${name%%T*}" != "$day" ]; then newest_of_day=1; fi
    day="${name%%T*}"
    if [ "$count" -le "$backups_kept" ] || [ "$path" = "$backup_dir" ]; then continue; fi
    if [ "$newest_of_day" -eq 1 ] && [[ "$name" > "$cutoff" ]]; then continue; fi
    kib="$(du -sk "$path" 2> /dev/null | cut -f1)" && [[ "$kib" =~ ^[0-9]+$ ]] || kib=""
    rm -rf "$path" || continue
    removed="$removed $(basename "$path")"
    # The list is only for the count: an install never fails for it.
    mkdir -p "$(dirname "$pruned_list")" 2> /dev/null \
      && printf '%s\t%s\n' "$kib" "$path" >> "$pruned_list" 2> /dev/null || true
  done <<< "$newest_first"
  [ -z "$removed" ] || echo "  Removed older database backups, keeping the newest $backups_kept and the newest of each day for the last $backups_kept_days days:$removed"
}

step=done
if [ "$mode" = apply ]; then
  echo "Installed 10db at the staged commit $head as $app_path."
else
  echo "Installed 10db from $ref at commit $head (GitHub run $run_id) as $app_path."
fi
if [ "$mode" = apply ]; then
  :
elif [ "$behind" -eq 0 ]; then
  echo "  That is the head of $ref."
else
  echo "  That is $behind commit$([ "$behind" -eq 1 ] || echo s) behind the head of $ref (${sha:0:12}); its build had not finished. Run this again later for a newer one."
fi
if [ -n "$backup" ]; then echo "  Database backup:  $backup"; fi
if [ -n "$previous_zip" ]; then
  keep_only_zip "$previous_zip"
  echo "  Previous app:     $previous_zip"
fi
prune_backups
# Launch Services may send the Dock icon to any other copy of the app left in Applications.
for leftover in "$app_path".*; do
  echo "$script_name: $leftover is another copy of 10db in Applications, which the Dock icon may open; zip it or delete it" >&2
done
if [ "$relaunch" -eq 1 ]; then
  echo "Starting 10db again. To go back to the previous app: quit 10db, then run make rollback-app."
else
  echo "Open 10db to start it. To go back to the previous app: quit 10db, then run make rollback-app."
fi
