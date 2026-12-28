//! Where the UI finds the daemon: on This Mac, the `daemon.json` it writes at start and the token this app
//! handed it (`window_token.rs`); on a host, its url and the token the Keychain keeps for it.

use std::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::hosts::Host;
use crate::supervisor::process_gone;
use crate::window_token::{OwnDaemon, WindowToken};

/// The file in the data directory where the daemon announces its pid and port.
const RUNTIME_INFO_FILE: &str = "daemon.json";

/// What the UI needs to reach the running daemon.
#[derive(Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonConnection {
    pub url: String,
    pub token: String,
    /// This Mac's daemon only: read from its `daemon.json`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol_version: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
    /// The Mac the window shows when it is not this one; `null` on This Mac.
    pub host: Option<Host>,
}

impl fmt::Debug for DaemonConnection {
    /// Everything but the token.
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DaemonConnection")
            .field("url", &self.url)
            .field("protocol_version", &self.protocol_version)
            .field("pid", &self.pid)
            .field("host", &self.host)
            .finish_non_exhaustive()
    }
}

/// The fields of `daemon.json` the shell uses; the daemon may add more.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    pid: u32,
    port: u16,
    protocol_version: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectionError {
    /// No `daemon.json`, or one a daemon that is gone left behind: the daemon hasn't started yet or stopped.
    NotRunning,
    /// `daemon.json` names a running daemon this app did not start, whose token it doesn't have.
    HeldByAnother,
    /// A runtime file exists but can't be read.
    Unreadable(String),
    /// A runtime file has unexpected contents.
    Invalid(String),
}

impl fmt::Display for ConnectionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotRunning => f.write_str("The 10db daemon is not running yet."),
            Self::HeldByAnother => {
                f.write_str("10db is waiting for another copy of itself to stop.")
            }
            Self::Unreadable(detail) => {
                write!(f, "Could not read the daemon's runtime files: {detail}")
            }
            Self::Invalid(detail) => write!(f, "The daemon's runtime files are invalid: {detail}"),
        }
    }
}

impl std::error::Error for ConnectionError {}

/// The data directory the daemon uses: `TENDB_DATA_DIR`, else `~/Library/Application Support/10db`.
#[must_use]
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("TENDB_DATA_DIR").filter(|value| !value.is_empty()) {
        return PathBuf::from(dir);
    }
    let home = std::env::var_os("HOME").map_or_else(|| PathBuf::from("/"), PathBuf::from);
    home.join("Library")
        .join("Application Support")
        .join("10db")
}

/// Which token opens the daemon `daemon.json` names.
#[derive(Debug, PartialEq, Eq)]
enum TokenSource<'a> {
    /// The one this app handed that daemon.
    HandedOver(&'a WindowToken),
    /// The daemon's own `ui-token` file.
    UiTokenFile,
}

/// The token source for the daemon with pid `named`, or `None` when the window may not connect to it. `external`
/// is `TENDB_EXTERNAL_DAEMON=1`: a daemon outside the app writes its own token. Otherwise only the daemon this app
/// started has one, and `own` is `None` once that has exited, so its token is never given out for whatever took
/// its place.
fn token_source(external: bool, own: Option<&OwnDaemon>, named: u32) -> Option<TokenSource<'_>> {
    if external {
        return Some(TokenSource::UiTokenFile);
    }
    own.filter(|daemon| daemon.pid == named)
        .map(|daemon| TokenSource::HandedOver(&daemon.token))
}

fn read_ui_token(dir: &Path) -> Result<String, ConnectionError> {
    let text = fs::read_to_string(dir.join("ui-token"))
        .map_err(|error| ConnectionError::Unreadable(format!("ui-token: {error}")))?;
    let token = text.trim();
    if token.is_empty() {
        return Err(ConnectionError::Invalid("ui-token is empty".to_owned()));
    }
    Ok(token.to_owned())
}

/// Reads the port the daemon announced in `dir` and pairs it with the token that opens it (`token_source`).
///
/// # Errors
///
/// `NotRunning` when `daemon.json` is absent or names a daemon that is gone, `HeldByAnother` when it names one
/// this app did not start, `Unreadable` when a file can't be read, and `Invalid` when `daemon.json` doesn't parse
/// or the token is empty.
pub fn read_connection(
    dir: &Path,
    external: bool,
    own: Option<&OwnDaemon>,
) -> Result<DaemonConnection, ConnectionError> {
    let info_text = match fs::read_to_string(dir.join(RUNTIME_INFO_FILE)) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err(ConnectionError::NotRunning);
        }
        Err(error) => return Err(ConnectionError::Unreadable(format!("daemon.json: {error}"))),
    };
    let info: RuntimeInfo = serde_json::from_str(&info_text)
        .map_err(|error| ConnectionError::Invalid(format!("daemon.json: {error}")))?;
    let token = match token_source(external, own, info.pid) {
        Some(TokenSource::HandedOver(token)) => token.expose().to_owned(),
        Some(TokenSource::UiTokenFile) => read_ui_token(dir)?,
        // A crash leaves the file behind, so its pid says whether there is a daemon to wait for.
        None if process_gone(info.pid) => return Err(ConnectionError::NotRunning),
        None => return Err(ConnectionError::HeldByAnother),
    };
    Ok(DaemonConnection {
        url: format!("http://127.0.0.1:{}", info.port),
        token,
        protocol_version: Some(info.protocol_version),
        pid: Some(info.pid),
        host: None,
    })
}

/// The pid and port in `dir`'s `daemon.json`, or `None` when the file is absent or doesn't parse.
/// The daemon writes the file once its server listens and removes it on a clean shutdown, so a
/// crash leaves it behind.
#[must_use]
pub fn read_runtime_info(dir: &Path) -> Option<(u32, u16)> {
    let text = fs::read_to_string(dir.join(RUNTIME_INFO_FILE)).ok()?;
    let info: RuntimeInfo = serde_json::from_str(&text).ok()?;
    Some((info.pid, info.port))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tendb-conn-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create scratch dir");
        dir
    }

    #[test]
    fn reads_the_runtime_files() {
        let dir = scratch("ok");
        fs::write(
            dir.join("daemon.json"),
            r#"{ "pid": 4242, "port": 51234, "protocolVersion": 1, "startedAt": "2026-10-13T12:00:00.000Z" }"#,
        )
        .expect("write daemon.json");
        fs::write(dir.join("ui-token"), "tok-123\n").expect("write ui-token");
        assert_eq!(
            read_connection(&dir, true, None),
            Ok(DaemonConnection {
                url: "http://127.0.0.1:51234".to_owned(),
                token: "tok-123".to_owned(),
                protocol_version: Some(1),
                pid: Some(4242),
                host: None,
            })
        );
    }

    #[test]
    fn a_missing_daemon_json_means_not_running() {
        assert_eq!(
            read_connection(&scratch("missing"), true, None),
            Err(ConnectionError::NotRunning)
        );
    }

    #[test]
    fn rejects_malformed_json() {
        let dir = scratch("bad-json");
        fs::write(dir.join("daemon.json"), "{ not json").expect("write");
        fs::write(dir.join("ui-token"), "tok").expect("write");
        assert!(matches!(
            read_connection(&dir, true, None),
            Err(ConnectionError::Invalid(_))
        ));
    }

    #[test]
    fn rejects_an_empty_token() {
        let dir = scratch("empty-token");
        fs::write(
            dir.join("daemon.json"),
            r#"{ "pid": 1, "port": 2, "protocolVersion": 1, "startedAt": "x" }"#,
        )
        .expect("write");
        fs::write(dir.join("ui-token"), "  \n").expect("write");
        assert!(matches!(
            read_connection(&dir, true, None),
            Err(ConnectionError::Invalid(_))
        ));
    }

    #[test]
    fn a_missing_token_is_unreadable() {
        let dir = scratch("no-token");
        fs::write(
            dir.join("daemon.json"),
            r#"{ "pid": 1, "port": 2, "protocolVersion": 1, "startedAt": "x" }"#,
        )
        .expect("write");
        assert!(matches!(
            read_connection(&dir, true, None),
            Err(ConnectionError::Unreadable(_))
        ));
    }

    #[test]
    fn only_the_daemon_this_app_started_and_that_still_runs_is_opened_with_the_handed_token() {
        let own = OwnDaemon {
            pid: 4242,
            token: WindowToken::make().expect("a token"),
        };
        let cases = [
            (
                "our child",
                false,
                Some(&own),
                4242,
                Some(TokenSource::HandedOver(&own.token)),
            ),
            ("another pid", false, Some(&own), 4243, None),
            ("our child has exited", false, None, 4242, None),
            ("external", true, None, 4242, Some(TokenSource::UiTokenFile)),
        ];
        for (name, external, child, named, expected) in cases {
            assert_eq!(token_source(external, child, named), expected, "{name}");
        }
    }

    #[test]
    fn serializes_camel_case_for_the_ui() {
        let conn = DaemonConnection {
            url: "u".to_owned(),
            token: "t".to_owned(),
            protocol_version: Some(1),
            pid: Some(7),
            host: None,
        };
        let json = serde_json::to_string(&conn).expect("serialize");
        assert_eq!(
            json,
            r#"{"url":"u","token":"t","protocolVersion":1,"pid":7,"host":null}"#
        );
    }
}
