//! A host's device token: a generic password in the login Keychain, read once per launch and kept in
//! the shell's memory. A token never goes into `window-hosts.json`, a log line or an error's text.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Serialize;

use crate::hosts::{HostError, HostList, host_url};

/// Where a host's token is kept, by url. The Keychain is the boundary; nothing else implements it in the app.
pub trait TokenStore: Send + Sync {
    /// `Ok(None)`: no item. `Err`: the store refused, which is never read as "no item".
    fn read(&self, url: &str) -> Result<Option<String>, HostError>;
    fn write(&self, url: &str, token: &str) -> Result<(), HostError>;
    /// An item already gone is `Ok`.
    fn delete(&self, url: &str) -> Result<(), HostError>;
}

/// Generic passwords in the login Keychain: service `<bundle identifier>.hosts`, account the host's url.
/// The service follows the bundle identifier, so the dev shell and the installed app never share items.
pub struct LoginKeychain {
    service: String,
}

impl LoginKeychain {
    #[must_use]
    pub fn new(bundle_identifier: &str) -> Self {
        Self {
            service: format!("{bundle_identifier}.hosts"),
        }
    }
}

#[cfg(target_os = "macos")]
mod keychain {
    use security_framework::base::Error;
    use security_framework::passwords::{
        PasswordOptions, delete_generic_password, generic_password, set_generic_password,
    };

    use super::{HostError, LoginKeychain, TokenStore};

    /// `errSecItemNotFound`.
    const ITEM_NOT_FOUND: i32 = -25300;

    /// The Keychain's own words, which name no secret.
    fn refused(error: Error) -> HostError {
        HostError::Store(format!("The Keychain refused: {error}"))
    }

    impl TokenStore for LoginKeychain {
        fn read(&self, url: &str) -> Result<Option<String>, HostError> {
            match generic_password(PasswordOptions::new_generic_password(&self.service, url)) {
                Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| {
                    HostError::Store("The Keychain item for this host is not text.".to_owned())
                }),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(None),
                Err(error) => Err(refused(error)),
            }
        }

        fn write(&self, url: &str, token: &str) -> Result<(), HostError> {
            set_generic_password(&self.service, url, token.as_bytes()).map_err(refused)
        }

        fn delete(&self, url: &str) -> Result<(), HostError> {
            match delete_generic_password(&self.service, url) {
                Err(error) if error.code() != ITEM_NOT_FOUND => Err(refused(error)),
                _ => Ok(()),
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
impl TokenStore for LoginKeychain {
    fn read(&self, _url: &str) -> Result<Option<String>, HostError> {
        Err(HostError::Store("There is no Keychain here.".to_owned()))
    }

    fn write(&self, _url: &str, _token: &str) -> Result<(), HostError> {
        Err(HostError::Store("There is no Keychain here.".to_owned()))
    }

    fn delete(&self, _url: &str) -> Result<(), HostError> {
        Err(HostError::Store("There is no Keychain here.".to_owned()))
    }
}

/// One host as `host_state` answers it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HostEntry {
    pub name: String,
    pub url: String,
    /// A token for it is in the Keychain.
    pub paired: bool,
}

/// What `host_state` answers; it never fails.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostState {
    pub hosts: Vec<HostEntry>,
    pub selected: Option<String>,
    /// The Keychain's own words when it refused the selected host's item; that host reads `paired: false`.
    pub keychain_error: Option<String>,
}

/// The hosts' tokens for this launch, each read from its store at most once until it answers.
pub struct HostTokens {
    store: Box<dyn TokenStore>,
    /// By url: `Some` a token, `None` no item. A refusal is not kept, so the next read asks again.
    known: Mutex<HashMap<String, Option<String>>>,
}

impl HostTokens {
    #[must_use]
    pub fn new(store: Box<dyn TokenStore>) -> Self {
        Self {
            store,
            known: Mutex::new(HashMap::new()),
        }
    }

    fn known(&self) -> MutexGuard<'_, HashMap<String, Option<String>>> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The token for `url`, from memory or else the store.
    ///
    /// # Errors
    ///
    /// `Store` when the store refuses.
    pub fn token(&self, url: &str) -> Result<Option<String>, HostError> {
        let mut known = self.known();
        if let Some(token) = known.get(url) {
            return Ok(token.clone());
        }
        let token = self.store.read(url)?;
        known.insert(url.to_owned(), token.clone());
        Ok(token)
    }

    /// The list in `dir`, each host's pairing and the Keychain's refusal of the selected one.
    #[must_use]
    pub fn state(&self, dir: &Path) -> HostState {
        let list = HostList::read(dir);
        let mut keychain_error = None;
        let hosts = list
            .hosts
            .into_iter()
            .map(|host| {
                let paired = match self.token(&host.url) {
                    Ok(token) => token.is_some(),
                    Err(error) => {
                        if list.selected.as_deref() == Some(host.url.as_str()) {
                            keychain_error = Some(error.to_string());
                        }
                        false
                    }
                };
                HostEntry {
                    name: host.name,
                    url: host.url,
                    paired,
                }
            })
            .collect();
        HostState {
            hosts,
            selected: list.selected,
            keychain_error,
        }
    }

    /// Validates `url`, writes the item, lists the host, runs `stop_sidecar`, then selects the host.
    ///
    /// # Errors
    ///
    /// `BadAddress` for an address the window may not call; `Store` when the Keychain or the file refuses.
    pub fn save_host(
        &self,
        dir: &Path,
        name: &str,
        url: &str,
        token: &str,
        stop_sidecar: impl FnOnce(),
    ) -> Result<(), HostError> {
        let url = host_url(url)?;
        let name = name.trim();
        if name.is_empty() {
            return Err(HostError::BadAddress(format!(
                "{url}: a host needs a name."
            )));
        }
        if token.is_empty() {
            return Err(HostError::Store(format!("{name} gave this Mac no token.")));
        }
        self.store.write(&url, token)?;
        self.known().insert(url.clone(), Some(token.to_owned()));
        let mut list = HostList::read(dir);
        list.upsert(name, &url);
        list.write(dir)?;
        stop_sidecar();
        list.select(Some(&url))?;
        list.write(dir)
    }

    /// Deletes the item and keeps the entry, which then reads `paired: false`.
    ///
    /// # Errors
    ///
    /// `Store` when the Keychain refuses.
    pub fn forget(&self, url: &str) -> Result<(), HostError> {
        self.store.delete(url)?;
        self.known().insert(url.to_owned(), None);
        Ok(())
    }

    /// Deletes the item, then the entry; the selected one falls back to This Mac.
    ///
    /// # Errors
    ///
    /// `Store` when the Keychain or the file refuses; the entry stays when the item could not be deleted.
    pub fn remove_host(&self, dir: &Path, url: &str) -> Result<(), HostError> {
        self.forget(url)?;
        let mut list = HostList::read(dir);
        if list.remove(url) {
            list.write(dir)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::Arc;

    const STUDIO: &str = "https://studio.tail1a2b.ts.net:4319";
    const TOKEN: &str = "tdb_dev01_c2VjcmV0LXRoYXQtbXVzdC1zdGF5LWluLXRoZS1rZXljaGFpbg";

    #[derive(Default)]
    struct Memory {
        items: Mutex<HashMap<String, String>>,
        refuse_reads: bool,
    }

    impl TokenStore for Arc<Memory> {
        fn read(&self, url: &str) -> Result<Option<String>, HostError> {
            if self.refuse_reads {
                return Err(HostError::Store(
                    "User interaction is not allowed.".to_owned(),
                ));
            }
            Ok(self.items.lock().expect("items").get(url).cloned())
        }

        fn write(&self, url: &str, token: &str) -> Result<(), HostError> {
            self.items
                .lock()
                .expect("items")
                .insert(url.to_owned(), token.to_owned());
            Ok(())
        }

        fn delete(&self, url: &str) -> Result<(), HostError> {
            self.items.lock().expect("items").remove(url);
            Ok(())
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tendb-hosts-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create scratch dir");
        dir
    }

    #[test]
    fn a_token_stays_in_its_store() {
        let dir = scratch("tokens");
        let memory = Arc::new(Memory::default());
        let tokens = HostTokens::new(Box::new(Arc::clone(&memory)));
        let mut stopped = false;
        tokens
            .save_host(&dir, "studio", STUDIO, TOKEN, || stopped = true)
            .expect("save");
        assert!(stopped);
        let bytes = fs::read_to_string(dir.join("window-hosts.json")).expect("hosts file");
        assert!(bytes.contains(STUDIO));
        assert!(!bytes.contains(TOKEN));
        assert!(!bytes.contains("c2VjcmV0"));
        assert_eq!(
            tokens.state(&dir),
            HostState {
                hosts: vec![HostEntry {
                    name: "studio".to_owned(),
                    url: STUDIO.to_owned(),
                    paired: true,
                }],
                selected: Some(STUDIO.to_owned()),
                keychain_error: None,
            }
        );

        tokens.remove_host(&dir, STUDIO).expect("remove");
        assert!(memory.items.lock().expect("items").is_empty());
        assert_eq!(HostList::read(&dir), HostList::default());

        // The Keychain refusing: the host reads unpaired with the Keychain's words, and nothing is deleted.
        let refusing = Arc::new(Memory {
            refuse_reads: true,
            ..Memory::default()
        });
        refusing
            .items
            .lock()
            .expect("items")
            .insert(STUDIO.to_owned(), TOKEN.to_owned());
        let mut list = HostList::default();
        list.upsert("studio", STUDIO);
        list.select(Some(STUDIO)).expect("select");
        list.write(&dir).expect("write");
        let state = HostTokens::new(Box::new(Arc::clone(&refusing))).state(&dir);
        assert_eq!(
            state.keychain_error.as_deref(),
            Some("User interaction is not allowed.")
        );
        assert!(!state.hosts[0].paired);
        assert_eq!(state.selected.as_deref(), Some(STUDIO));
        assert_eq!(refusing.items.lock().expect("items").len(), 1);
        assert_eq!(HostList::read(&dir), list);
    }
}
