//! The window's token for a daemon this app starts. It reaches the daemon over its stdin and the window through
//! `daemon_connection`, and is never in a file, an environment variable or a log.

use std::fmt;
use std::fs::File;
use std::io::{self, Read};

/// A token for one daemon: made as it is spawned, and worth nothing to the next one.
#[derive(Clone, PartialEq, Eq)]
pub struct WindowToken(String);

impl WindowToken {
    /// 32 bytes from the system's random source, as lowercase hex.
    ///
    /// # Errors
    ///
    /// When `/dev/urandom` can't be read.
    pub fn make() -> io::Result<Self> {
        let mut bytes = [0_u8; 32];
        File::open("/dev/urandom")?.read_exact(&mut bytes)?;
        let hex = bytes
            .iter()
            .flat_map(|byte| [byte >> 4, byte & 0xf])
            .filter_map(|digit| char::from_digit(u32::from(digit), 16))
            .collect();
        Ok(Self(hex))
    }

    /// The token itself, for the daemon's stdin and the window's connection only.
    #[must_use]
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for WindowToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("WindowToken(hidden)")
    }
}

/// The daemon this app started, while it runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnDaemon {
    pub pid: u32,
    /// The token this daemon was handed.
    pub token: WindowToken,
}
