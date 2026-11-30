//! The Macs this window may show besides this one: `window-hosts.json` in the data directory, written
//! by the shell only, and the rules for a host's address. A host's id is its url. The file never holds
//! a token; those are in the login Keychain (`host_tokens.rs`).

use std::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use serde::{Deserialize, Serialize};

/// The only port the window's policy allows.
pub const SHARE_PORT: u16 = 4319;
/// The host list, beside the daemon's own files; the daemon never reads it.
const HOSTS_FILE: &str = "window-hosts.json";
/// Every host is a Mac on the builder's tailnet.
const TAILNET_SUFFIX: &str = ".ts.net";

/// A Mac the window can show, named as its host calls itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Host {
    pub name: String,
    /// `https://<name>.ts.net:4319`, as `host_url` writes it.
    pub url: String,
}

/// The hosts this window knows and the one it shows; `selected` is `None` for This Mac.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostList {
    pub hosts: Vec<Host>,
    pub selected: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostError {
    /// An address the window may not call.
    BadAddress(String),
    /// A url the list does not name.
    Unknown(String),
    /// The file or the Keychain refused; the text is their own words.
    Store(String),
    /// The list's file is there but is not a list: its full path and what is wrong with it.
    Unreadable(String),
}

impl fmt::Display for HostError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadAddress(detail) | Self::Store(detail) | Self::Unreadable(detail) => {
                f.write_str(detail)
            }
            Self::Unknown(url) => write!(f, "No host at {url} is listed on this Mac."),
        }
    }
}

impl std::error::Error for HostError {}

/// https only, a host ending `.ts.net`, port 4319 (named or left out) and no other, no path, query or user.
///
/// # Errors
///
/// `BadAddress` naming what is wrong with `address`.
pub fn host_url(address: &str) -> Result<String, HostError> {
    let refuse = |why: &str| Err(HostError::BadAddress(format!("{address}: {why}")));
    // The authority is split by hand: the url crate drops a port of 443, which must be refused.
    let Some(rest) = address.strip_prefix("https://") else {
        return refuse("10db reaches another Mac over https only.");
    };
    // A backslash is a path separator to the url crate, which would move it out of the authority.
    if rest.contains('\\') {
        return refuse("a host's address has no path, query or fragment.");
    }
    let (authority, tail) = rest
        .find(['/', '?', '#'])
        .map_or((rest, ""), |end| rest.split_at(end));
    if !tail.is_empty() && tail != "/" {
        return refuse("a host's address has no path, query or fragment.");
    }
    if authority.contains('@') {
        return refuse("a host's address has no user name.");
    }
    let (name, port) = match authority.split_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (authority, None),
    };
    // Digits only: `u16::from_str` takes a leading `+`, and a second `:` is no port at all.
    if port.is_some_and(|port| {
        !port.bytes().all(|byte| byte.is_ascii_digit()) || port.parse::<u16>() != Ok(SHARE_PORT)
    }) {
        return refuse("10db reaches another Mac on port 4319 only.");
    }
    let Ok(parsed) = url::Url::parse(&format!("https://{name}")) else {
        return refuse("not a host name.");
    };
    let Some(url::Host::Domain(domain)) = parsed.host() else {
        return refuse("not a host name.");
    };
    let label = domain.strip_suffix(TAILNET_SUFFIX).unwrap_or_default();
    if label.is_empty() || label.ends_with('.') {
        return refuse("a host is a Mac on your tailnet, named `<name>.ts.net`.");
    }
    Ok(format!("https://{domain}:{SHARE_PORT}"))
}

impl HostList {
    /// The list in `dir`; a missing file is empty, showing This Mac. A file that is there but can't be
    /// read is an error, never an empty list, so a paired window never looks unpaired and is never
    /// written over.
    ///
    /// # Errors
    ///
    /// `Unreadable` naming the file when it holds no list; `Store` when the file can't be opened.
    pub fn read(dir: &Path) -> Result<HostList, HostError> {
        let path = dir.join(HOSTS_FILE);
        let unreadable = |detail: &dyn fmt::Display| {
            HostError::Unreadable(format!("{}: {detail}", path.display()))
        };
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(HostList::default()),
            // Bytes that are not UTF-8 are as broken as JSON that is not a list.
            Err(error) if error.kind() == ErrorKind::InvalidData => {
                return Err(unreadable(&error));
            }
            Err(error) => {
                return Err(HostError::Store(format!("{}: {error}", path.display())));
            }
        };
        let mut list =
            serde_json::from_str::<HostList>(&text).map_err(|error| unreadable(&error))?;
        // A selection the list doesn't name shows This Mac rather than a host with no entry.
        if let Some(selected) = &list.selected
            && !list.hosts.iter().any(|host| &host.url == selected)
        {
            list.selected = None;
        }
        Ok(list)
    }

    /// The list in `dir`, or, when its file holds no list, an empty one after the file is moved aside to
    /// `window-hosts.json.unreadable`, its bytes kept. Only Use This Mac takes this way past a broken file.
    ///
    /// # Errors
    ///
    /// `Store` when the file can't be opened or moved aside.
    pub fn read_or_set_aside(dir: &Path) -> Result<HostList, HostError> {
        match Self::read(dir) {
            Err(HostError::Unreadable(_)) => {
                let path = dir.join(HOSTS_FILE);
                fs::rename(&path, dir.join(format!("{HOSTS_FILE}.unreadable")))
                    .map_err(|error| HostError::Store(format!("{}: {error}", path.display())))?;
                Ok(HostList::default())
            }
            read => read,
        }
    }

    /// Writes `window-hosts.json` whole beside itself, then renames it over the old one.
    ///
    /// # Errors
    ///
    /// `Store` when the file can't be written.
    pub fn write(&self, dir: &Path) -> Result<(), HostError> {
        let store = |error: std::io::Error| HostError::Store(format!("{HOSTS_FILE}: {error}"));
        let text = serde_json::to_string_pretty(self)
            .map_err(|error| HostError::Store(format!("{HOSTS_FILE}: {error}")))?;
        fs::create_dir_all(dir).map_err(store)?;
        let staged = dir.join(format!("{HOSTS_FILE}.tmp"));
        fs::write(&staged, text).map_err(store)?;
        fs::rename(&staged, dir.join(HOSTS_FILE)).map_err(store)
    }

    /// Lists a host; the same url replaces its entry.
    pub fn upsert(&mut self, name: &str, url: &str) {
        let host = Host {
            name: name.to_owned(),
            url: url.to_owned(),
        };
        match self.hosts.iter_mut().find(|listed| listed.url == url) {
            Some(listed) => *listed = host,
            None => self.hosts.push(host),
        }
    }

    /// Drops a host; removing the selected host selects This Mac. False when `url` was not listed.
    pub fn remove(&mut self, url: &str) -> bool {
        let before = self.hosts.len();
        self.hosts.retain(|host| host.url != url);
        if self.selected.as_deref() == Some(url) {
            self.selected = None;
        }
        self.hosts.len() != before
    }

    /// Shows a listed host, or This Mac for `None`.
    ///
    /// # Errors
    ///
    /// `Unknown` for a url not listed.
    pub fn select(&mut self, url: Option<&str>) -> Result<(), HostError> {
        if let Some(url) = url
            && !self.hosts.iter().any(|host| host.url == url)
        {
            return Err(HostError::Unknown(url.to_owned()));
        }
        self.selected = url.map(str::to_owned);
        Ok(())
    }
}

/// Whether the shell runs its own daemon: never with `TENDB_EXTERNAL_DAEMON=1`, never while a host is selected.
#[must_use]
pub fn sidecar_wanted(external_daemon: bool, selected: Option<&str>) -> bool {
    !external_daemon && selected.is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    const STUDIO: &str = "https://studio.tail1a2b.ts.net:4319";

    #[test]
    fn the_address_and_list_rules() {
        for refused in [
            "http://studio.tail1a2b.ts.net:4319",
            "https://studio.example.com:4319",
            "https://ts.net:4319",
            "https://studio.ts.net.example.com:4319",
            "https://studio.tail1a2b.ts.net:4319/devices",
            "https://studio.tail1a2b.ts.net:4319?x=1",
            "https://me@studio.tail1a2b.ts.net:4319",
            "https://studio.tail1a2b.ts.net:443",
            "https://studio.tail1a2b.ts.net:8443",
            "https://studio.tail1a2b.ts.net:10000",
            r"https://studio.tail1a2b.ts.net\devices:4319",
            "https://studio.tail1a2b.ts.net:443:4319",
            "https://studio.tail1a2b.ts.net:+4319",
            "studio.tail1a2b.ts.net",
            "",
        ] {
            assert!(
                matches!(host_url(refused), Err(HostError::BadAddress(_))),
                "{refused} was accepted"
            );
        }
        assert_eq!(host_url(STUDIO).as_deref(), Ok(STUDIO));
        assert_eq!(
            host_url("https://Studio.tail1a2b.ts.net/").as_deref(),
            Ok(STUDIO)
        );

        let mut list = HostList::default();
        list.upsert("studio", STUDIO);
        list.upsert("mac-studio", STUDIO);
        list.upsert("mini", "https://mini.tail1a2b.ts.net:4319");
        assert_eq!(list.hosts.len(), 2);
        assert_eq!(list.hosts[0].name, "mac-studio");

        assert!(matches!(
            list.select(Some("https://other.tail1a2b.ts.net:4319")),
            Err(HostError::Unknown(_))
        ));
        assert_eq!(list.selected, None);
        assert_eq!(list.select(Some(STUDIO)), Ok(()));
        assert_eq!(list.selected.as_deref(), Some(STUDIO));
        assert!(list.remove(STUDIO));
        assert_eq!(list.selected, None);
        assert!(!list.remove(STUDIO));

        assert!(sidecar_wanted(false, None));
        assert!(!sidecar_wanted(false, Some(STUDIO)));
        assert!(!sidecar_wanted(true, None));
        assert!(!sidecar_wanted(true, Some(STUDIO)));
    }
}
