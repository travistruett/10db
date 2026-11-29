//! What the window's startup screen asks the shell while the daemon comes up: when it was started,
//! the steps it reported, why it stopped, and whether this launch is the one after a self-update.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::supervisor::{EXIT_ALREADY_RUNNING, EXIT_REFUSED_CONFIG, EXIT_SCHEMA_MISMATCH};

/// The file the daemon appends its startup steps to, one JSON object per line, before its API is up.
/// Its name matches `BOOT_STEPS_FILE` in `apps/daemon/src/daemon/boot-steps.ts`.
const BOOT_STEPS_FILE: &str = "boot-steps.jsonl";
/// Where the daemon keeps the outcome of the install that last quit this app; the script writes it just
/// before it opens the new app.
const UPDATE_STATUS_FILE: &str = "self-update/status.json";
/// How recent that outcome must be for this launch to count as the relaunch after the install.
const UPDATE_RELAUNCH_WINDOW: Duration = Duration::from_mins(10);
/// A step the daemon wrote this long before the shell spawned it still belongs to an earlier daemon.
const STEP_SKEW_MS: u64 = 1_000;
/// How much of the end of the sidecar log the can't-start screen shows.
const LOG_TAIL_LINES: usize = 8;
const LOG_TAIL_BYTES: u64 = 8 * 1024;
const COMMIT_LENGTH: usize = 40;

/// One step the daemon reported, as the window lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BootStep {
    pub label: String,
    /// Milliseconds since the epoch.
    pub at: u64,
}

/// Why the daemon is not running, in words, with the end of its log.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ExitReport {
    pub reason: String,
    pub detail: String,
}

/// Everything the startup screen reads from the shell; the window polls it until the daemon answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupStatus {
    /// Milliseconds since the epoch at which the shell spawned the daemon.
    pub daemon_started_at: Option<u64>,
    pub steps: Vec<BootStep>,
    pub exit: Option<ExitReport>,
    /// The commit this launch installs, when the app was relaunched by a self-update.
    pub updating_to: Option<String>,
}

#[derive(Debug, Deserialize)]
struct UpdateStatus {
    ok: bool,
    mode: String,
    commit: String,
}

/// Milliseconds since the epoch.
#[must_use]
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

/// The daemon's steps written at or after `since_ms` (less a little skew); a line that doesn't parse is
/// skipped, because the daemon may be half way through writing it.
#[must_use]
pub fn read_boot_steps(data_dir: &Path, since_ms: u64) -> Vec<BootStep> {
    let Ok(text) = fs::read_to_string(data_dir.join(BOOT_STEPS_FILE)) else {
        return Vec::new();
    };
    text.lines()
        .filter_map(|line| serde_json::from_str::<BootStep>(line).ok())
        .filter(|step| step.at.saturating_add(STEP_SKEW_MS) >= since_ms)
        .collect()
}

/// The commit a self-update has just installed, when this launch is the app's relaunch after it: the
/// install's outcome is a recent success of an apply, naming a full commit.
#[must_use]
pub fn updating_to(data_dir: &Path, now: SystemTime) -> Option<String> {
    let path = data_dir.join(UPDATE_STATUS_FILE);
    let modified = fs::metadata(&path).and_then(|meta| meta.modified()).ok()?;
    if now.duration_since(modified).ok()? > UPDATE_RELAUNCH_WINDOW {
        return None;
    }
    let status: UpdateStatus = serde_json::from_str(&fs::read_to_string(&path).ok()?).ok()?;
    let commit = status.commit.trim();
    let is_commit = commit.len() == COMMIT_LENGTH && commit.chars().all(|c| c.is_ascii_hexdigit());
    (status.ok && status.mode == "apply" && is_commit).then(|| commit.to_owned())
}

/// A daemon's exit in words the builder can act on.
#[must_use]
pub fn describe_exit(code: Option<i32>) -> String {
    match code {
        Some(EXIT_ALREADY_RUNNING) => {
            "Another 10db daemon holds the data folder, and 10db is waiting for it.".to_owned()
        }
        Some(EXIT_SCHEMA_MISMATCH) => {
            "The database doesn’t match this build; restarting would meet the same error."
                .to_owned()
        }
        Some(EXIT_REFUSED_CONFIG) => {
            "The daemon refused a setting; restarting would meet the same one.".to_owned()
        }
        Some(code) => format!("The daemon exited with code {code} before it came up."),
        None => "The daemon stopped, or could not be started, before it came up.".to_owned(),
    }
}

/// The last lines of the log at `path`, or an empty string when it can't be read.
#[must_use]
pub fn log_tail(path: &Path) -> String {
    let read = || -> std::io::Result<String> {
        let mut file = File::open(path)?;
        let length = file.metadata()?.len();
        file.seek(SeekFrom::Start(length.saturating_sub(LOG_TAIL_BYTES)))?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    let text = read().unwrap_or_default();
    let lines: Vec<&str> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    lines[lines.len().saturating_sub(LOG_TAIL_LINES)..].join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("tendb-startup-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("self-update")).expect("create scratch dir");
        dir
    }

    #[test]
    fn boot_steps_skip_a_torn_line_and_an_earlier_daemons_steps() {
        let dir = scratch("steps");
        fs::write(
            dir.join(BOOT_STEPS_FILE),
            "{\"label\":\"Old\",\"at\":1000}\n{\"label\":\"Opening the database\",\"at\":50000}\n{\"label\":\"Upd",
        )
        .expect("write steps");
        let steps = read_boot_steps(&dir, 50_000);
        assert_eq!(
            steps,
            vec![BootStep {
                label: "Opening the database".to_owned(),
                at: 50_000
            }]
        );
    }

    #[test]
    fn only_a_recent_successful_apply_names_the_update() {
        let dir = scratch("update");
        let commit = "0123456789abcdef0123456789abcdef01234567";
        let status = dir.join(UPDATE_STATUS_FILE);
        fs::write(
            &status,
            format!(
                r#"{{"ok":true,"mode":"apply","step":"done","message":"","commit":"{commit}"}}"#
            ),
        )
        .expect("write status");
        assert_eq!(
            updating_to(&dir, SystemTime::now()),
            Some(commit.to_owned())
        );
        // An hour later the file is an old outcome, not this launch's.
        let later = SystemTime::now() + Duration::from_secs(3_600);
        assert_eq!(updating_to(&dir, later), None);
        fs::write(
            &status,
            format!(
                r#"{{"ok":false,"mode":"apply","step":"copy","message":"x","commit":"{commit}"}}"#
            ),
        )
        .expect("write failed status");
        assert_eq!(updating_to(&dir, SystemTime::now()), None);
    }

    #[test]
    fn an_exit_is_described_by_its_code() {
        assert!(describe_exit(Some(3)).contains("database"));
        assert!(describe_exit(Some(1)).contains("code 1"));
        assert!(describe_exit(None).contains("stopped"));
    }
}
