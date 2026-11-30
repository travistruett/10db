//! A host's device token: a generic password in the login Keychain, read once per launch and kept in
//! the shell's memory. Whether a host is paired is asked of the item's attributes, which shows no
//! dialog; only the selected host's secret is read. A refusal is kept until the window asks to retry,
//! so a denied dialog never comes back by itself. A token never goes into `window-hosts.json`, a log
//! line or an error's text.

use std::collections::{HashMap, HashSet};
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
    /// A token for it is in the Keychain and no answer this launch refused it.
    pub paired: bool,
    /// Something at its url answered 401 to the token this launch; the item is kept.
    pub rejected: bool,
}

/// What `host_state` answers when the list can be read.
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
    /// Urls whose token drew a 401 this launch. A 401 may come from another 10db on the same address, so
    /// the item is never deleted for it: the host reads unpaired until a retry, a save, a remove or a
    /// restart.
    rejected: Mutex<HashSet<String>>,
}

impl HostTokens {
    #[must_use]
    pub fn new(store: Box<dyn TokenStore>) -> Self {
        Self {
            store,
            known: Mutex::new(HashMap::new()),
            asking: Mutex::new(()),
            rejected: Mutex::new(HashSet::new()),
        }
    }

    fn known(&self) -> MutexGuard<'_, HashMap<String, Item>> {
        self.known.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn rejected(&self) -> MutexGuard<'_, HashSet<String>> {
        self.rejected.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Marks `url`'s token refused: the host reads unpaired and rejected, and its item stays.
    pub fn reject(&self, url: &str) {
        self.rejected().insert(url.to_owned());
    }

    fn get(&self, url: &str) -> Option<Item> {
        self.known().get(url).cloned()
    }

    /// Asks the store when `stale` says what is known is not enough, and keeps its answer unless a save
    /// or forget wrote one meanwhile. What is known answers before `asking` is taken, so a dialog open for
    /// one host never holds up another that is already known.
    fn ask(
        &self,
        url: &str,
        stale: fn(Option<&Item>) -> bool,
        query: impl FnOnce() -> Item,
    ) -> Item {
        if let Some(item) = self.get(url).filter(|item| !stale(Some(item))) {
            return item;
        }
        let _asking = self.asking.lock().unwrap_or_else(PoisonError::into_inner);
        // Another caller may have asked while this one waited for `asking`.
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
    /// forgets the refusals and the 401s, so the Keychain and the hosts are asked again.
    ///
    /// # Errors
    ///
    /// `Unreadable` or `Store` when the list's file can't be read.
    pub fn state(&self, dir: &Path, retry: bool) -> Result<HostState, HostError> {
        if retry {
            self.known()
                .retain(|_, item| !matches!(item, Item::Refused(_)));
            self.rejected().clear();
        }
        let list = HostList::read(dir)?;
        let mut keychain_error = None;
        let hosts = list
            .hosts
            .into_iter()
            .map(|host| {
                let rejected = self.rejected().contains(&host.url);
                let paired = !rejected
                    && self.paired(&host.url).unwrap_or_else(|words| {
                        if list.selected.as_deref() == Some(host.url.as_str()) {
                            keychain_error = Some(words);
                        }
                        false
                    });
                HostEntry {
                    name: host.name,
                    url: host.url,
                    paired,
                    rejected,
                }
            })
            .collect();
        Ok(HostState {
            hosts,
            selected: list.selected,
            keychain_error,
        })
    }

    /// Validates `url`, writes the item, lists the host, runs `stop_sidecar`, then selects the host.
    ///
    /// # Errors
    ///
    /// `BadAddress` for an address the window may not call; `Store` when the Keychain or the file refuses;
    /// `Unreadable` when the list's file holds no list, which is left as it is.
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
        // Read first: a list that can't be read is never written over.
        let mut list = HostList::read(dir)?;
        self.store.write(&url, token)?;
        self.known()
            .insert(url.clone(), Item::Token(token.to_owned()));
        self.rejected().remove(&url);
        list.upsert(name, &url);
        list.write(dir)?;
        stop_sidecar();
        list.select(Some(&url))?;
        list.write(dir)
    }

    /// Deletes the item; the host then reads `paired: false`.
    fn forget(&self, url: &str) -> Result<(), HostError> {
        self.store.delete(url)?;
        self.known().insert(url.to_owned(), Item::Absent);
        Ok(())
    }

    /// Deletes the item, then the entry; the selected one falls back to This Mac. A host whose token drew a
    /// 401 loses its entry even when the Keychain keeps the item: that key opens nothing, and a later
    /// pairing writes over it.
    ///
    /// # Errors
    ///
    /// `Store` when the Keychain or the file refuses; the entry of a host not rejected stays when the item
    /// could not be deleted. `Unreadable` when the list's file holds no list, which is left as it is.
    pub fn remove_host(&self, dir: &Path, url: &str) -> Result<(), HostError> {
        let rejected = self.rejected().contains(url);
        match self.forget(url) {
            Err(_) if rejected => {}
            forgot => forgot?,
        }
        let mut list = HostList::read(dir)?;
        if list.remove(url) {
            list.write(dir)?;
        }
        self.rejected().remove(url);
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
    use std::sync::mpsc::{self, Receiver, Sender};
    use std::thread;
    use std::time::Duration;

    const STUDIO: &str = "https://studio.tail1a2b.ts.net:4319";
    const LAPTOP: &str = "https://laptop.tail1a2b.ts.net:4319";
    const DEADLINE: Duration = Duration::from_secs(5);
    const TOKEN: &str = "tdb_dev01_c2VjcmV0LXRoYXQtbXVzdC1zdGF5LWluLXRoZS1rZXljaGFpbg";

    #[derive(Default)]
    struct Memory {
        items: Mutex<HashMap<String, String>>,
        refuse_reads: bool,
        refuse_deletes: bool,
        /// Every query that would show the Keychain's dialog.
        asked: AtomicUsize,
        /// A url whose next query stands for an open dialog: it says it has opened, then waits to be closed.
        dialog: Mutex<Option<Dialog>>,
    }

    /// The url it is shown for, the sender that says it opened and the receiver that waits for it to close.
    type Dialog = (String, Sender<()>, Receiver<()>);

    impl TokenStore for Arc<Memory> {
        fn exists(&self, url: &str) -> Result<bool, HostError> {
            self.read(url).map(|token| token.is_some())
        }

        fn read(&self, url: &str) -> Result<Option<String>, HostError> {
            self.asked.fetch_add(1, Ordering::SeqCst);
            let dialog = self
                .dialog
                .lock()
                .expect("dialog")
                .take_if(|(shown_for, _, _)| shown_for == url);
            if let Some((_, opened, closed)) = dialog {
                opened.send(()).expect("the test is waiting");
                closed.recv().expect("the test closes the dialog");
            }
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
            if self.refuse_deletes {
                return Err(HostError::Store(
                    "The Keychain refused: the item can't be deleted.".to_owned(),
                ));
            }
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
            Ok(HostState {
                hosts: vec![HostEntry {
                    name: "studio".to_owned(),
                    url: STUDIO.to_owned(),
                    paired: true,
                    rejected: false,
                }],
                selected: Some(STUDIO.to_owned()),
                keychain_error: None,
            })
        );

        tokens.remove_host(&dir, STUDIO).expect("remove");
        assert!(memory.items.lock().expect("items").is_empty());
        assert_eq!(HostList::read(&dir), Ok(HostList::default()));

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
        let state = HostTokens::new(Box::new(Arc::clone(&refusing)))
            .state(&dir, false)
            .expect("state");
        assert_eq!(
            state.keychain_error.as_deref(),
            Some("User interaction is not allowed.")
        );
        assert!(!state.hosts[0].paired);
        assert_eq!(state.selected.as_deref(), Some(STUDIO));
        assert_eq!(refusing.items.lock().expect("items").len(), 1);
        assert_eq!(HostList::read(&dir), Ok(list));
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }

    #[test]
    fn a_list_that_cannot_be_read_is_an_error() {
        let dir = scratch("unreadable");
        let file = dir.join("window-hosts.json");
        assert_eq!(HostList::read(&dir), Ok(HostList::default()));

        let garbage = b"{\"hosts\": [{\"name\": \"studio\", \"url\": ";
        fs::write(&file, garbage).expect("write garbage");
        match HostList::read(&dir) {
            Err(HostError::Unreadable(detail)) => {
                assert!(detail.contains(&file.display().to_string()), "{detail}");
            }
            other => panic!("a broken list read as {other:?}"),
        }
        let tokens = HostTokens::new(Box::new(Arc::new(Memory::default())));
        assert!(tokens.state(&dir, false).is_err());
        assert!(
            tokens
                .save_host(&dir, "studio", STUDIO, TOKEN, || {})
                .is_err()
        );
        assert!(tokens.remove_host(&dir, STUDIO).is_err());
        assert_eq!(fs::read(&file).expect("hosts file"), garbage);

        assert_eq!(HostList::read_or_set_aside(&dir), Ok(HostList::default()));
        assert_eq!(
            fs::read(dir.join("window-hosts.json.unreadable")).expect("set aside"),
            garbage
        );
        assert!(!file.exists());
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }

    #[test]
    fn a_refused_key_keeps_its_item() {
        let dir = scratch("rejected");
        selected_studio(&dir);
        let memory = Arc::new(Memory {
            refuse_deletes: true,
            ..Memory::default()
        });
        memory
            .items
            .lock()
            .expect("items")
            .insert(STUDIO.to_owned(), TOKEN.to_owned());
        let tokens = HostTokens::new(Box::new(Arc::clone(&memory)));
        let paired = |state: HostState| (state.hosts[0].paired, state.hosts[0].rejected);
        assert_eq!(tokens.state(&dir, false).map(paired), Ok((true, false)));

        // A 401 keeps the item: the host reads unpaired until a retry.
        tokens.reject(STUDIO);
        assert_eq!(tokens.state(&dir, false).map(paired), Ok((false, true)));
        assert_eq!(memory.items.lock().expect("items").len(), 1);
        assert_eq!(tokens.state(&dir, true).map(paired), Ok((true, false)));

        // A host not rejected keeps its entry when the Keychain won't delete the item.
        assert!(tokens.remove_host(&dir, STUDIO).is_err());
        assert_eq!(HostList::read(&dir).map(|list| list.hosts.len()), Ok(1));

        // A rejected one loses its entry anyway, so it can be removed.
        tokens.reject(STUDIO);
        tokens.remove_host(&dir, STUDIO).expect("remove");
        assert_eq!(HostList::read(&dir), Ok(HostList::default()));
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }

    fn selected_studio(dir: &Path) {
        let mut list = HostList::default();
        list.upsert("studio", STUDIO);
        list.select(Some(STUDIO)).expect("select");
        list.write(dir).expect("write");
    }

    // Value: protects=a known host's lookup never waits on another host's Keychain dialog;
    // fails_when=ask takes the dialog lock before reading what is known; why_new=escaped bug merged in #1064;
    // no_claim=two unknown hosts still ask one at a time.
    #[test]
    fn a_known_host_answers_while_a_dialog_is_open_for_another() {
        let dir = scratch("dialog");
        let memory = Arc::new(Memory::default());
        memory
            .items
            .lock()
            .expect("items")
            .insert(LAPTOP.to_owned(), TOKEN.to_owned());
        let tokens = Arc::new(HostTokens::new(Box::new(Arc::clone(&memory))));
        tokens
            .save_host(&dir, "studio", STUDIO, TOKEN, || {})
            .expect("save");

        let (opened_tx, opened) = mpsc::channel();
        let (close, closed) = mpsc::channel();
        *memory.dialog.lock().expect("dialog") = Some((LAPTOP.to_owned(), opened_tx, closed));
        let asking = {
            let tokens = Arc::clone(&tokens);
            thread::spawn(move || tokens.token(LAPTOP))
        };
        opened.recv_timeout(DEADLINE).expect("the dialog opens");

        let (answer_tx, answer) = mpsc::channel();
        {
            let tokens = Arc::clone(&tokens);
            thread::spawn(move || answer_tx.send(tokens.token(STUDIO)));
        }
        let known = answer.recv_timeout(DEADLINE);
        close.send(()).expect("close the dialog");
        assert_eq!(
            known.expect("the known host answered while the dialog was open"),
            Ok(Some(TOKEN.to_owned()))
        );
        assert_eq!(
            asking.join().expect("the asking thread"),
            Ok(Some(TOKEN.to_owned()))
        );
        fs::remove_dir_all(&dir).expect("remove scratch dir");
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
        let refused = |retry| {
            tokens
                .state(&dir, retry)
                .expect("state")
                .keychain_error
                .is_some()
        };
        assert!(refused(false));
        let asked = refusing.asked.load(Ordering::SeqCst);
        assert!(refused(false));
        assert!(tokens.token(STUDIO).is_err());
        assert_eq!(refusing.asked.load(Ordering::SeqCst), asked);
        assert!(refused(true));
        assert!(refusing.asked.load(Ordering::SeqCst) > asked);
        fs::remove_dir_all(&dir).expect("remove scratch dir");
    }
}
