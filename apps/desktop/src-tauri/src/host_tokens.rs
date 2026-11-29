//! A host's device token: a generic password in the login Keychain, read once per launch and kept in
//! the shell's memory. Whether a host is paired is asked of the item's attributes, which shows no
//! dialog; only the selected host's secret is read. A refusal is kept until the window asks to retry,
//! so a denied dialog never comes back by itself. A token never goes into `window-hosts.json`, a log
//! line or an error's text.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::Serialize;

use crate::hosts::{HostError, HostList, host_url};

/// Where a host's token is kept, by url. The Keychain is the boundary; nothing else implements it in the app.
pub trait TokenStore: Send + Sync {
    /// Whether an item exists, from its attributes alone, which shows no dialog. `Err`: the store refused.
    fn exists(&self, url: &str) -> Result<bool, HostError>;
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
    use security_framework::item::{ItemClass, ItemSearchOptions};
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
        fn exists(&self, url: &str) -> Result<bool, HostError> {
            let found = ItemSearchOptions::new()
                .class(ItemClass::generic_password())
                .service(&self.service)
                .account(url)
                .load_attributes(true)
                .limit(1)
                .search();
            match found {
                Ok(items) => Ok(!items.is_empty()),
                Err(error) if error.code() == ITEM_NOT_FOUND => Ok(false),
                Err(error) => Err(refused(error)),
            }
        }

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
    fn exists(&self, _url: &str) -> Result<bool, HostError> {
        Err(HostError::Store("There is no Keychain here.".to_owned()))
    }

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

/// What this launch knows of one host's item.
#[derive(Debug, Clone)]
enum Item {
    /// The secret, read once.
    Token(String),
    /// Its attributes were found; the secret is not read yet.
    Present,
    Absent,
    /// The Keychain's own words, kept until a retry.
    Refused(String),
}

impl Item {
    fn from_read(read: Result<Option<String>, HostError>) -> Self {
        match read {
            Ok(Some(token)) => Self::Token(token),
            Ok(None) => Self::Absent,
            Err(error) => Self::Refused(error.to_string()),
        }
    }
}

/// The hosts' tokens for this launch. Each item is asked of the store at most once until a retry, and
/// `known` is never held while the store answers, which may wait on a dialog.
pub struct HostTokens {
    store: Box<dyn TokenStore>,
    known: Mutex<HashMap<String, Item>>,
    /// Held while the store is asked, so two callers never raise two dialogs for one item.
    asking: Mutex<()>,
}

impl HostTokens {
    #[must_use]
    pub fn new(store: Box<dyn TokenStore>) -> Self {
        Self {
            store,
            known: Mutex::new(HashMap::new()),
            asking: Mutex::new(()),
        }
    }

    fn known(&self) -> MutexGuard<'_, HashMap<String, Item>> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn get(&self, url: &str) -> Option<Item> {
        self.known().get(url).cloned()
    }

    /// Asks the store when `stale` says what is known is not enough, and keeps its answer unless a save
    /// or forget wrote one meanwhile.
    fn ask(
        &self,
        url: &str,
        stale: fn(Option<&Item>) -> bool,
        query: impl FnOnce() -> Item,
    ) -> Item {
        let _asking = self.asking.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(item) = self.get(url).filter(|item| !stale(Some(item))) {
            return item;
        }
        let answer = query();
        let mut known = self.known();
        match known.get(url) {
            Some(item) if !stale(Some(item)) => item.clone(),
            _ => {
                known.insert(url.to_owned(), answer.clone());
                answer
            }
        }
    }

    /// Whether `url` has an item, from memory or else its attributes. `Err`: the Keychain's refusal.
    fn paired(&self, url: &str) -> Result<bool, String> {
        let item = self.ask(
            url,
            |item| item.is_none(),
            || match self.store.exists(url) {
                Ok(true) => Item::Present,
                Ok(false) => Item::Absent,
                Err(error) => Item::Refused(error.to_string()),
            },
        );
        match item {
            Item::Token(_) | Item::Present => Ok(true),
            Item::Absent => Ok(false),
            Item::Refused(words) => Err(words),
        }
    }

    /// The token for `url`, from memory or else the store, which may show the Keychain's dialog.
    ///
    /// # Errors
    ///
    /// `Store` when the store refuses, now or earlier in this launch with no retry since.
    pub fn token(&self, url: &str) -> Result<Option<String>, HostError> {
        let item = self.ask(
            url,
            |item| matches!(item, None | Some(Item::Present)),
            || Item::from_read(self.store.read(url)),
        );
        match item {
            Item::Token(token) => Ok(Some(token)),
            Item::Absent => Ok(None),
            Item::Refused(words) => Err(HostError::Store(words)),
            Item::Present => Err(HostError::Store(
                "The Keychain item for this host could not be read.".to_owned(),
            )),
        }
    }

    /// The list in `dir`, each host's pairing and the Keychain's refusal of the selected one. `retry`
    /// forgets the refusals, so the Keychain is asked again.
    #[must_use]
    pub fn state(&self, dir: &Path, retry: bool) -> HostState {
        if retry {
            self.known()
                .retain(|_, item| !matches!(item, Item::Refused(_)));
        }
        let list = HostList::read(dir);
        let mut keychain_error = None;
        let hosts = list
            .hosts
            .into_iter()
            .map(|host| {
                let paired = self.paired(&host.url).unwrap_or_else(|words| {
                    if list.selected.as_deref() == Some(host.url.as_str()) {
                        keychain_error = Some(words);
                    }
                    false
                });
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
        self.known()
            .insert(url.clone(), Item::Token(token.to_owned()));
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
        self.known().insert(url.to_owned(), Item::Absent);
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
    use std::sync::atomic::{AtomicUsize, Ordering};

    const STUDIO: &str = "https://studio.tail1a2b.ts.net:4319";
    const TOKEN: &str = "tdb_dev01_c2VjcmV0LXRoYXQtbXVzdC1zdGF5LWluLXRoZS1rZXljaGFpbg";

    #[derive(Default)]
    struct Memory {
        items: Mutex<HashMap<String, String>>,
        refuse_reads: bool,
        /// Every query that would show the Keychain's dialog.
        asked: AtomicUsize,
    }

    impl TokenStore for Arc<Memory> {
        fn exists(&self, url: &str) -> Result<bool, HostError> {
            self.read(url).map(|token| token.is_some())
        }

        fn read(&self, url: &str) -> Result<Option<String>, HostError> {
            self.asked.fetch_add(1, Ordering::SeqCst);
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
            tokens.state(&dir, false),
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
        let state = HostTokens::new(Box::new(Arc::clone(&refusing))).state(&dir, false);
        assert_eq!(
            state.keychain_error.as_deref(),
            Some("User interaction is not allowed.")
        );
        assert!(!state.hosts[0].paired);
        assert_eq!(state.selected.as_deref(), Some(STUDIO));
        assert_eq!(refusing.items.lock().expect("items").len(), 1);
        assert_eq!(HostList::read(&dir), list);
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }

    fn selected_studio(dir: &Path) {
        let mut list = HostList::default();
        list.upsert("studio", STUDIO);
        list.select(Some(STUDIO)).expect("select");
        list.write(dir).expect("write");
    }

    #[test]
    fn a_refusal_is_kept_until_a_retry() {
        let dir = scratch("refusal");
        selected_studio(&dir);
        let refusing = Arc::new(Memory {
            refuse_reads: true,
            ..Memory::default()
        });
        let tokens = HostTokens::new(Box::new(Arc::clone(&refusing)));
        assert!(tokens.state(&dir, false).keychain_error.is_some());
        let asked = refusing.asked.load(Ordering::SeqCst);
        assert!(tokens.state(&dir, false).keychain_error.is_some());
        assert!(tokens.token(STUDIO).is_err());
        assert_eq!(refusing.asked.load(Ordering::SeqCst), asked);
        assert!(tokens.state(&dir, true).keychain_error.is_some());
        assert!(refusing.asked.load(Ordering::SeqCst) > asked);
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }
}
