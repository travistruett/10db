# Where the installed 10db and its data live, where install-app.sh and rollback-app.sh keep the
# previous app, and the lock, running check and app handling they share. Sourced by both, never
# run; the sourcing script sets `script_name` first.
#
# TENDB_INSTALL_APPLICATIONS_DIR, TENDB_INSTALL_DATA_DIR, TENDB_INSTALL_LSREGISTER and
# TENDB_INSTALL_STAMP move the places, replace Launch Services and fix the clock, for the repo
# tests. TENDB_DATA_DIR is deliberately not read: the app opened from Finder never sees this
# shell's environment, so a TENDB_DATA_DIR here (the dev data in .dev/data, say) is not the app's.
# Written for macOS's /bin/bash 3.2: no mapfile, and no expansion of an empty array under set -u.

apps_dir="${TENDB_INSTALL_APPLICATIONS_DIR:-/Applications}"
data_dir="${TENDB_INSTALL_DATA_DIR:-$HOME/Library/Application Support/10db}"
app_path="$apps_dir/10db.app"
# The daemon's database file (apps/daemon/src/daemon/start.ts).
db_file="$data_dir/10db.sqlite"
# The app an install replaces is kept here as one zip, not renamed in Applications: Launch Services
# follows a renamed bundle, so the Dock and Spotlight would go on opening the old copy.
previous_dir="$(dirname "$data_dir")/10db-previous"
lock_dir="$apps_dir/.10db-install.lock"
# Where rollback-app.sh names the commit of the app it replaced, for the daemon's self-update
# (ROLLBACK_MARKER in apps/daemon/src/self-update/script-installer.ts).
rollback_marker="$data_dir/self-update/rolled-back-from"
locked=0
lsregister="${TENDB_INSTALL_LSREGISTER:-/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister}"

# The commands that mention an executable under Contents/MacOS of a 10db.app bundle, wherever it is,
# or of a copy named 10db.app.<something>: the window (tendb-desktop) and the daemon (tendb-node,
# running daemon.mjs or srt.mjs). A command line may say anything, so this only finds the candidates:
# a process is the app when it runs such an executable (runs_app_executable), never because its
# arguments name one. Each of them holds the database, except the builder MCP bridge below.
app_process_pattern='/10db\.app(\.[^/]*)?/Contents/MacOS/'
# The path, as the kernel knows it, of the executable of a process that is the app. The name the
# executable must have follows it.
app_executable_prefix='(^|/)10db\.app(\.[^/]*)?/Contents/MacOS/'
# The bridge a builder's MCP client keeps running (tendb-node running builder-mcp.mjs) matches the
# pattern above but opens no database, and a client keeps it for as long as its session lasts, so
# it must not hold an install back.
bridge_process_pattern='/Contents/Resources/daemon/builder-mcp\.mjs'
# What running_pids returns when it cannot tell whether a process that is there runs the app. The
# check fails closed: it never reads such a process as not the app.
unverifiable_status=70

# The step a failure belongs to and its message, for the status file install-app.sh writes when it
# is run by 10db itself (--status-file).
step=""
last_failure=""
fail() {
  last_failure="$*"
  echo "$script_name: $*" >&2
  exit 1
}

# UTC to the second, so names sort in time order across time zones and daylight saving. An install
# stamps the database backup and the zip of the app it replaces with the same value, which is how a
# rollback finds the backup that goes with an app.
new_stamp() {
  if [ -n "${TENDB_INSTALL_STAMP:-}" ]; then
    echo "$TENDB_INSTALL_STAMP"
  else
    date -u +%Y%m%dT%H%M%SZ
  fi
}
is_stamp() { [[ "$1" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; }
if [ -n "${TENDB_INSTALL_STAMP:-}" ] && ! is_stamp "$TENDB_INSTALL_STAMP"; then
  fail "TENDB_INSTALL_STAMP is '$TENDB_INSTALL_STAMP', not a UTC stamp such as 20261029T101500Z"
fi

# Beside the data directory, as the backups made by hand are: ~/Library/Application Support/10db-backup-<stamp>.
backup_file_for() { echo "$(dirname "$data_dir")/$(basename "$data_dir")-backup-$1/10db.sqlite"; }
previous_zip_for() { echo "$previous_dir/10db-$1.zip"; }

# Pids install-app.sh --apply --quit-first was told the running 10db is (--quit-pid, the daemon's
# own and its shell's), space separated. A second check beside the listing below, by pid.
quit_pids=""

# Prints the pids pgrep finds for a pattern on the whole command, one per line. Only a line that is a
# plain number is a pid: whatever else the listing holds belongs to the command that matched, and is
# never read as one. Returns pgrep's own status when it cannot look (2 or more).
#
# -a because macOS's pgrep otherwise leaves out its caller and all its ancestors: the self-update's
# script is the daemon's child and the window's grandchild (detached starts a new session, not a new
# parent), so without it neither can be seen until the daemon exits.
matching_pids() {
  local listing status=0 line
  listing="$(pgrep -a -f "$1")" || status=$?
  case "$status" in
    0) ;;
    1) return 0 ;;
    *) return "$status" ;;
  esac
  while IFS= read -r line; do
    if [[ "$line" =~ ^[0-9]+$ ]]; then echo "$line"; fi
  done <<< "$listing"
}

# Whether process $1 runs an executable of a 10db.app bundle, named $2 when given: 0 when it does, 1
# when it does not or is gone, 2 when it is there and cannot be told. The answer is the file the
# process was started from, which lsof reads from the kernel (the "txt" mappings, one of which is the
# executable); a command line, which a process may set to anything, never decides.
runs_app_executable() {
  local pid="$1" wanted="${2:-[^/]+}" mapped line pattern
  pattern="$app_executable_prefix$wanted\$"
  mapped="$(lsof -nP -a -p "$pid" -d txt -Fn 2> /dev/null)" || true
  while IFS= read -r line; do
    case "$line" in
      n/*) if [[ "${line#n}" =~ $pattern ]]; then return 0; fi ;;
    esac
  done <<< "$mapped"
  if [ -n "$mapped" ]; then return 1; fi
  # Nothing mapped: gone, or not one this user may look at, or lsof failed. kill -0 sends nothing; it
  # only says whether the pid is there, which the app (this user's) always is.
  if kill -0 "$pid" 2> /dev/null; then return 2; fi
  return 1
}

# Prints the pids of the app's processes that hold the database (all of the app's but the bridge),
# and those of quit_pids that are still alive, on one line; nothing when none runs. Returns pgrep's
# own status when it cannot look (2 or more), and unverifiable_status when a process is there that
# it cannot tell. It prints numbers only.
running_pids() {
  local candidates bridge pid pids="" alive="" status
  candidates="$(matching_pids "$app_process_pattern")" || return $?
  if [ -n "$candidates" ]; then
    bridge="$(matching_pids "$bridge_process_pattern")" || return $?
    bridge=" $(echo $bridge) "
    for pid in $candidates; do
      case "$bridge" in *" $pid "*) continue ;; esac
      status=0
      runs_app_executable "$pid" || status=$?
      case "$status" in
        0) pids="$pids $pid" ;;
        1) ;;
        *) return "$unverifiable_status" ;;
      esac
    done
  fi
  for pid in $quit_pids; do
    # A pid that is not a number above 1 would reach kill as a group or a flag.
    if ! [[ "$pid" =~ ^[0-9]+$ ]] || [ "$pid" -le 1 ]; then return "$unverifiable_status"; fi
    if kill -0 "$pid" 2> /dev/null; then
      case " $pids " in *" $pid "*) ;; *) alive="$alive $pid" ;; esac
    fi
  done
  echo $pids $alive
}

# running_pids, asked again for a few seconds while it cannot tell. A process that has ended is still
# there until its parent reaps it, with no executable to tell it by, so for a moment it looks like one
# that cannot be told. One that stays so is still answered with unverifiable_status.
settled_pids() {
  local looks=5 pids status
  while :; do
    status=0
    pids="$(running_pids)" || status=$?
    looks=$((looks - 1))
    if [ "$status" -ne "$unverifiable_status" ] || [ "$looks" -eq 0 ]; then break; fi
    sleep "${TENDB_INSTALL_QUIT_POLL_SECONDS:-1}"
  done
  echo "$pids"
  return "$status"
}

refuse_while_running() {
  local pids status=0
  pids="$(settled_pids)" || status=$?
  [ "$status" -eq 0 ] || fail "could not check whether 10db is running (exit $status)"
  [ -z "$pids" ] || fail "10db is running (process $pids). Quit it with ⌘Q, then run this again. This script never quits 10db for you."
}

# The window alone: quitting it stops the daemon, which sees its stdin close.
desktop_process_pattern='/10db\.app(\.[^/]*)?/Contents/MacOS/tendb-desktop'
quit_attempted=0

# The window's bundle identifier (apps/desktop/src-tauri/tauri.conf.json).
desktop_bundle_id="app.10db.desktop"

# Sends SIGTERM to each process that runs the window's executable (tendb-desktop of a 10db.app
# bundle) and to no other. kill runs through env as a program of its own, as pgrep does.
signal_windows() {
  local windows pid status
  windows="$(matching_pids "$desktop_process_pattern")" || return $?
  for pid in $windows; do
    status=0
    runs_app_executable "$pid" tendb-desktop || status=$?
    case "$status" in
      0) env kill -TERM "$pid" 2> /dev/null || true ;;
      1) ;;
      *) return "$unverifiable_status" ;;
    esac
  done
}

# Asks the running 10db to quit, as ⌘Q would, and waits until no process of the app is left and every
# --quit-pid is gone. Only 10db's own update calls it (install-app.sh --quit-first), after it made sure
# nothing was mid-session; it never kills the daemon itself.
#
# The request is the app's own quit (an Apple event to the bundle id, what `osascript -e 'quit app'`
# from a shell sends), which runs the shell's exit path and stops the daemon cleanly, and finds the
# app without a process listing. The fallback, for when that request is refused (Automation not
# allowed, no GUI session), is a SIGTERM to the window alone: the daemon sees its stdin close and
# stops, where a SIGTERM to the daemon would leave the window open. Only a process that runs the
# window's executable is signalled (signal_windows), whatever other commands mention it.
# Nothing is installed unless every one of those processes has exited within the bound.
quit_app() {
  local limit="${TENDB_INSTALL_QUIT_SECONDS:-90}" waited=0 status=0 pids=""
  step=quit
  quit_attempted=1
  pids="$(settled_pids)" || fail "could not check whether 10db is running (exit $?)"
  # An Apple event to an app that is not running may start it; nothing to quit then.
  if [ -n "$pids" ]; then
    if ! osascript -e "with timeout of 20 seconds" -e "tell application id \"$desktop_bundle_id\" to quit" \
      -e "end timeout" > /dev/null; then
      echo "$script_name: 10db did not take the quit request; signalling its window instead" >&2
      # A window that cannot be found or told is still waited for below, which fails closed.
      signal_windows || true
    fi
  fi
  while :; do
    status=0
    pids="$(running_pids)" || status=$?
    # A process that cannot be told is most likely one of the app's on its way out: waited for as one
    # that still runs, and never installed over.
    if [ "$status" -ne 0 ] && { [ "$status" -ne "$unverifiable_status" ] || [ "$waited" -ge "$limit" ]; }; then
      fail "could not check whether 10db has quit (exit $status)"
    fi
    if [ "$status" -eq 0 ] && [ -z "$pids" ]; then return 0; fi
    [ "$waited" -lt "$limit" ] || fail "10db could not be quit: it did not quit within $limit seconds (still running: process $pids), so nothing was installed and the app in Applications is unchanged"
    waited=$((waited + 1))
    sleep "${TENDB_INSTALL_QUIT_POLL_SECONDS:-1}"
  done
}

# One install or rollback at a time: two at once would replace each other's apps.
take_lock() {
  if mkdir "$lock_dir" 2> /dev/null; then
    locked=1
    return 0
  fi
  [ -e "$lock_dir" ] || fail "could not create $lock_dir; can you write to $apps_dir?"
  fail "another make install-app or make rollback-app holds $lock_dir. If neither is running, one was interrupted: look with ls -d \"$app_path\"* \"$previous_dir\"/*, remove the lock with rmdir \"$lock_dir\", then run make rollback-app if 10db.app is missing or broken."
}
release_lock() {
  if [ "$locked" -eq 1 ]; then
    rmdir "$lock_dir" 2> /dev/null || echo "$script_name: could not remove $lock_dir; remove it with rmdir" >&2
    locked=0
  fi
}

# Zips the installed app to $1 and tests the zip; only a whole zip that holds the app's Info.plist
# gets the name. Returns 1, leaving no file, when either step fails.
zip_app() {
  local zip="$1" partial="$1.partial" listing
  mkdir -p "$previous_dir" || return 1
  if ditto -c -k --keepParent "$app_path" "$partial" && unzip -tq "$partial" > /dev/null 2>&1 \
    && listing="$(unzip -Z1 "$partial")" && grep -qx '10db.app/Contents/Info.plist' <<< "$listing" \
    && mv "$partial" "$zip"; then
    return 0
  fi
  rm -f "$partial"
  return 1
}

# Unpacks the one app bundle in a zip into a new folder beside the kept zips and prints its path.
# A zip made by hand may name its bundle otherwise; it still holds exactly one, with an Info.plist.
unpack_app() {
  local zip="$1" stage entry found="" count=0
  unzip -tq "$zip" > /dev/null 2>&1 || {
    echo "$script_name: $zip does not test as a whole zip" >&2
    return 1
  }
  stage="$(mktemp -d "$previous_dir/.unpack.XXXXXX")" || return 1
  if ! ditto -x -k "$zip" "$stage"; then
    rm -rf "$stage"
    return 1
  fi
  for entry in "$stage"/*; do
    [ "$(basename "$entry")" != __MACOSX ] || continue
    count=$((count + 1))
    found="$entry"
  done
  if [ "$count" -ne 1 ] || [ ! -f "$found/Contents/Info.plist" ]; then
    echo "$script_name: $zip does not hold one app with a Contents/Info.plist" >&2
    rm -rf "$stage"
    return 1
  fi
  echo "$found"
}

# Moves a bundle unpack_app printed into place, then removes its unpack folder whether or not the
# move worked; the zip it came from stays.
move_unpacked() {
  local stage
  stage="$(dirname "$1")"
  case "$stage" in "$previous_dir"/.unpack.*) ;; *) return 1 ;; esac
  if mv "$1" "$app_path"; then
    rm -rf "$stage"
    return 0
  fi
  rm -rf "$stage"
  return 1
}

# Refuses an app in place that has no Info.plist: it is no whole app to zip and keep.
refuse_broken_app() {
  if [ -e "$app_path" ] && [ ! -f "$app_path/Contents/Info.plist" ]; then
    fail "$app_path has no Contents/Info.plist, so it is not a whole app: move it aside, out of Applications, then run $1"
  fi
}

# Points the Dock, Launchpad and Spotlight at the app now in place.
register_app() {
  "$lsregister" -f -R "$app_path" \
    || echo "$script_name: lsregister could not register $app_path; if the Dock opens an old copy, run: \"$lsregister\" -f -R \"$app_path\"" >&2
}

# The app is unsigned, so Gatekeeper refuses any copy that carries com.apple.quarantine. This clears
# it on the installed app alone, without following symlinks out of the bundle. Returns 1 when it
# is still set, so a cleanup can report it without stopping.
clear_quarantine() {
  local attributes
  xattr -r -s -d com.apple.quarantine "$app_path" || return 1
  attributes="$(xattr -r -s -l "$app_path")" || return 1
  case "$attributes" in *com.apple.quarantine*) return 1 ;; esac
}

# The stamp in a name these scripts made, 10db-<stamp>.zip, or nothing for any other name.
zip_stamp() {
  local name="${1##*/}"
  name="${name#10db-}"
  name="${name%.zip}"
  if [ "${1##*/}" = "10db-$name.zip" ] && is_stamp "$name"; then echo "$name"; fi
}

# Deletes every kept zip these scripts made but $1; zips named by hand stay. Called only once $1 is
# tested and the app swap has finished.
keep_only_zip() {
  local zip
  for zip in "$previous_dir"/10db-*.zip; do
    [ -e "$zip" ] && [ "$zip" != "$1" ] && [ -n "$(zip_stamp "$zip")" ] || continue
    rm -f "$zip"
  done
}
