//! The 10db desktop shell: a menu-bar app that supervises the daemon and shows its UI.

mod app_page;
mod connection;
mod dictation;
mod dictation_helper;
mod host_tokens;
mod hosts;
mod pick_files;
mod pick_rules;
mod preview;
mod sign_in_state;
mod snapshot;
mod startup_status;
mod supervisor;
mod switch_gate;
mod tray;
mod web_link;
mod window_navigation;
mod window_token;

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};

use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{AppHandle, Manager, RunEvent, State, Webview, Window, WindowEvent};
use tauri_plugin_opener::OpenerExt;

use connection::DaemonConnection;
use host_tokens::{HostState, HostTokens, LoginKeychain};
use hosts::{HostError, HostList, sidecar_wanted};
use startup_status::StartupStatus;
use supervisor::Supervisor;
use switch_gate::SwitchGate;
use tray::{TrayCounts, TrayItems};
use window_token::OwnDaemon;

/// This Mac's daemon and what starting it again needs. The slot is `None` while a host is selected,
/// and always with `TENDB_EXTERNAL_DAEMON=1`, when a development daemon runs outside the app.
struct Sidecar {
    slot: Mutex<Option<Supervisor>>,
    /// One switch at a time, so two never interleave their stops, starts and writes; Quit waits for it.
    switches: SwitchGate,
    resource_dir: PathBuf,
    data_dir: PathBuf,
    external: bool,
}

impl Sidecar {
    fn slot(&self) -> MutexGuard<'_, Option<Supervisor>> {
        self.slot.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The daemon this app runs now, with the window's token for it.
    fn own_daemon(&self) -> Option<OwnDaemon> {
        self.slot().as_ref().and_then(Supervisor::own_daemon)
    }

    /// The stop Quit makes: it waits up to the supervisor's stop timeout.
    fn stop(&self) {
        let supervisor = self.slot().take();
        if let Some(supervisor) = supervisor {
            supervisor.stop();
        }
    }

    /// Starts or stops this Mac's daemon to match the selection on disk. A list that can't be read
    /// changes nothing: the window says so, and Use This Mac sets the file aside.
    fn reconcile(&self) {
        let Ok(list) = HostList::read(&self.data_dir) else {
            return;
        };
        if sidecar_wanted(self.external, list.selected.as_deref()) {
            let mut slot = self.slot();
            if slot.is_none() {
                *slot = Some(Supervisor::start(
                    self.resource_dir.clone(),
                    self.data_dir.clone(),
                ));
            }
        } else {
            self.stop();
        }
    }
}

/// Runs `work` on a blocking thread: a Keychain read may wait on its prompt, and a sidecar stop up to 30 s.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Runs one switch of host. It ends, failed or not, by matching the sidecar to the selection on disk,
/// so a failure after the stop never leaves This Mac with no daemon. It returns once that has ended.
/// Once Quit has begun it changes nothing and says so.
async fn switch(
    app: AppHandle,
    step: impl FnOnce(&Sidecar, &HostTokens) -> Result<(), HostError> + Send + 'static,
) -> Result<(), String> {
    blocking(move || {
        let sidecar = app.state::<Sidecar>();
        sidecar
            .switches
            .run(|| {
                let result = step(&sidecar, &app.state::<HostTokens>());
                sidecar.reconcile();
                result.map_err(|error| error.to_string())
            })
            .unwrap_or_else(|| {
                Err("10db is quitting, so the Mac it shows was not changed.".to_owned())
            })
    })
    .await
}

/// Where the UI connects. On This Mac, the port the running daemon announced and the token this app handed it;
/// with a host selected, its url and the token the Keychain keeps for it, and no `daemon.json` is read.
#[tauri::command]
async fn daemon_connection(app: AppHandle) -> Result<DaemonConnection, String> {
    blocking(move || {
        let sidecar = app.state::<Sidecar>();
        let dir = &sidecar.data_dir;
        let list = HostList::read(dir).map_err(|error| error.to_string())?;
        let Some(host) = list
            .selected
            .and_then(|url| list.hosts.into_iter().find(|host| host.url == url))
        else {
            return connection::read_connection(dir, sidecar.external, sidecar.own_daemon().as_ref())
                .map_err(|error| error.to_string());
        };
        match app.state::<HostTokens>().token(&host.url) {
            Ok(Some(token)) => Ok(DaemonConnection {
                url: host.url.clone(),
                token,
                protocol_version: None,
                pid: None,
                host: Some(host),
            }),
            Ok(None) => Err(format!(
                "This Mac is no longer paired with {name}. To pair it again, open Settings › Devices on \
                 {name}, press Pair a Device, and type the code it shows into Pair Again here.",
                name = host.name
            )),
            Err(error) => Err(error.to_string()),
        }
    })
    .await
}

/// The hosts, which one the window shows and whether each is paired. Fails only when the list's file
/// can't be read, naming it. A Keychain refusal is answered in `keychainError`, and a 401 as a host's
/// `rejected`; both are kept until the window asks again with `retry`.
#[tauri::command]
async fn host_state(app: AppHandle, retry: Option<bool>) -> Result<HostState, String> {
    blocking(move || {
        let dir = app.state::<Sidecar>().data_dir.clone();
        app.state::<HostTokens>()
            .state(&dir, retry.unwrap_or(false))
            .map_err(|error| error.to_string())
    })
    .await
}

/// Keeps a newly paired host's token, lists the host, stops this Mac's daemon, then selects it.
#[tauri::command]
async fn save_host(app: AppHandle, name: String, url: String, token: String) -> Result<(), String> {
    switch(app, move |sidecar, tokens| {
        tokens.save_host(&sidecar.data_dir, &name, &url, &token, || sidecar.stop())
    })
    .await
}

/// A host: stops this Mac's daemon, then writes the selection. `None`: writes it, then starts the daemon;
/// a list that can't be read is set aside first, so This Mac is always a way out.
#[tauri::command]
async fn select_host(app: AppHandle, url: Option<String>) -> Result<(), String> {
    switch(app, move |sidecar, _| {
        let mut list = if url.is_some() {
            HostList::read(&sidecar.data_dir)?
        } else {
            HostList::read_or_set_aside(&sidecar.data_dir)?
        };
        list.select(url.as_deref())?;
        if url.is_some() {
            sidecar.stop();
        }
        list.write(&sidecar.data_dir)
    })
    .await
}

/// Something at a host's url answered 401 to its token: the host reads unpaired for this launch and its
/// Keychain item is kept, since the answer may have come from another 10db on the same address.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn reject_host_token(tokens: State<'_, HostTokens>, url: String) {
    tokens.reject(&url);
}

/// Deletes a host's entry and its item; the selected one falls back to This Mac, whose daemon starts.
#[tauri::command]
async fn remove_host(app: AppHandle, url: String) -> Result<(), String> {
    switch(app, move |sidecar, tokens| {
        tokens.remove_host(&sidecar.data_dir, &url)
    })
    .await
}

/// How the daemon's start is going, for the window's startup screen. A development daemon that runs
/// outside the app, or a host the window shows, has no start for the shell to report.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn startup_status(sidecar: State<'_, Sidecar>) -> StartupStatus {
    let supervisor = sidecar.slot().clone();
    supervisor.as_ref().map_or_else(
        || StartupStatus {
            daemon_started_at: None,
            steps: Vec::new(),
            exit: None,
            updating_to: None,
        },
        Supervisor::startup_status,
    )
}

/// Opens the sidecar's log in the default app, from the startup screen's Open Log.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn open_sidecar_log(app: tauri::AppHandle, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    let supervisor = sidecar
        .slot()
        .clone()
        .ok_or_else(|| "This window runs against a daemon the shell did not start.".to_owned())?;
    let log = supervisor.sidecar_log();
    app.opener()
        .open_path(log.to_string_lossy(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// Starts the daemon again after the supervisor gave up on it, from the startup screen's Try Again.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn retry_daemon_start(sidecar: State<'_, Sidecar>) {
    let supervisor = sidecar.slot().clone();
    if let Some(supervisor) = supervisor {
        supervisor.retry();
    }
}

/// The UI reports lanes, open cards and keep-awake; the tray shows them.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn update_tray(
    items: State<'_, TrayItems>,
    lanes: u32,
    inbox: u32,
    keep_awake: bool,
) -> Result<(), String> {
    items
        .apply(&TrayCounts {
            lanes,
            inbox,
            keep_awake,
        })
        .map_err(|error| error.to_string())
}

/// Opens one page of a project's app in the default browser; refuses any address that is not
/// `http` or `https` on a loopback host. Async so the open runs off the main thread.
#[tauri::command]
async fn open_app_page(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let page = app_page::loopback_page(&url).map_err(|refusal| format!("{url}: {refusal}"))?;
    // The plugin's Rust API is not held to the scope its commands check, so the scope can stay
    // free of `http`.
    app.opener()
        .open_url(page.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// The argument the login item launches the app with; such a launch leaves the window hidden.
const AT_LOGIN_ARG: &str = "--at-login";

fn launched_at_login() -> bool {
    std::env::args().skip(1).any(|arg| arg == AT_LOGIN_ARG)
}

fn external_daemon() -> bool {
    std::env::var("TENDB_EXTERNAL_DAEMON").is_ok_and(|value| value == "1")
}

/// A page loaded again no longer knows of its recording, so the recording ends.
fn on_page_load(webview: &Webview, payload: &PageLoadPayload<'_>) {
    if payload.event() != PageLoadEvent::Started {
        return;
    }
    if preview::is_preview(webview.label()) {
        preview::dictation::end(webview.app_handle(), webview.label());
    } else {
        webview
            .state::<dictation::Dictation>()
            .cancel(webview.label());
    }
}

fn on_window_event(window: &Window, event: &WindowEvent) {
    if preview::is_preview(window.label()) {
        let previews = window.state::<preview::Previews>();
        match event {
            // A preview closes for real; its picks already in a draft stay there.
            WindowEvent::Destroyed => {
                preview::dictation::end(window.app_handle(), window.label());
                preview::forget(&previews, window.label());
            }
            WindowEvent::Focused(in_front) => {
                preview::dictation::focused(&previews, window.label(), *in_front);
            }
            _ => {}
        }
        return;
    }
    // Closing the window keeps work running (spec §3); Quit is in the menu bar.
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        // What was said is kept for the draft; nothing records in a window nobody sees.
        window.state::<dictation::Dictation>().stop(window.label());
        if let Err(error) = window.hide() {
            eprintln!("10db: could not hide the window: {error}");
        }
    }
}

/// Starts the shell and blocks until the app quits.
///
/// # Panics
///
/// Panics if the Tauri runtime cannot start; there is no window yet to report the error in.
pub fn run() {
    let app = tauri::Builder::default()
        // Registered first so a second launch is caught before anything else starts.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        // Opens a pull request in the default browser; the webview follows no target="_blank" link.
        .plugin(tauri_plugin_opener::init())
        // The native folder panel, for choosing a project's checkout.
        .plugin(tauri_plugin_dialog::init())
        // Open at Login: a LaunchAgent the window turns on or off, only in the installed app.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .macos_launcher(tauri_plugin_autostart::MacosLauncher::LaunchAgent)
                .arg(AT_LOGIN_ARG)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            daemon_connection,
            host_state,
            save_host,
            select_host,
            reject_host_token,
            remove_host,
            startup_status,
            open_sidecar_log,
            retry_daemon_start,
            update_tray,
            open_app_page,
            dictation::dictation_start,
            dictation::dictation_stop,
            dictation::dictation_cancel,
            web_link::open_web_link,
            pick_files::pick_files_or_folders,
            pick_files::read_picked_file,
            preview::open_preview,
            preview::drop_preview_picks,
            preview::flash_preview_pick,
            preview::close_preview,
            preview::preview_copies,
            preview::preview_target,
            preview::add_pick,
            preview::remove_pick,
            preview::show_composer,
            preview::dictation::preview_dictation,
            preview::dictation::tidied_preview_words
        ])
        .on_page_load(on_page_load)
        .manage(dictation::Dictation::default())
        .setup(|app| {
            let items = tray::build(app.handle())?;
            app.manage(items);
            app.manage(pick_files::PickedFiles::default());
            let resource_dir = app.path().resource_dir()?;
            let data_dir = connection::data_dir();
            let external = external_daemon();
            // A list that can't be read starts nothing: the window says so before any daemon runs.
            let supervisor = HostList::read(&data_dir)
                .is_ok_and(|list| sidecar_wanted(external, list.selected.as_deref()))
                .then(|| Supervisor::start(resource_dir.clone(), data_dir.clone()));
            app.manage(Sidecar {
                slot: Mutex::new(supervisor),
                switches: SwitchGate::default(),
                resource_dir,
                data_dir,
                external,
            });
            app.manage(HostTokens::new(Box::new(LoginKeychain::new(
                &app.config().identifier,
            ))));
            app.manage(preview::Previews::default());
            window_navigation::build_main_window(app.handle())?;
            // At login 10db starts in the menu bar; the window opens from the tray or the Dock.
            if launched_at_login()
                && let Some(window) = app.get_webview_window(window_navigation::MAIN)
                && let Err(error) = window.hide()
            {
                eprintln!("10db: could not hide the window at login: {error}");
            }
            Ok(())
        })
        .on_window_event(on_window_event)
        .build(tauri::generate_context!())
        .expect("the 10db shell failed to start");

    app.run(|handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => tray::show_main_window(handle),
        // A switch that is running finishes first, so the app never exits between its stop and its write.
        RunEvent::Exit => {
            handle.state::<dictation::Dictation>().quit();
            let sidecar = handle.state::<Sidecar>();
            sidecar.switches.quit(|| sidecar.stop());
        }
        _ => {}
    });
}
