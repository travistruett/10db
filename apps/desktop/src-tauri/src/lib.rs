//! The 10db desktop shell: a menu-bar app that supervises the daemon and shows its UI.

mod app_page;
mod connection;
mod dictation;
mod pick_rules;
mod preview;
mod sign_in_state;
mod snapshot;
mod startup_status;
mod supervisor;
mod tray;
mod web_link;

use tauri::{Manager, RunEvent, State, WindowEvent};
use tauri_plugin_opener::OpenerExt;

use connection::DaemonConnection;
use startup_status::StartupStatus;
use supervisor::Supervisor;
use tray::{TrayCounts, TrayItems};

/// The sidecar supervisor; `None` when a development daemon runs outside the app.
struct Sidecar(Option<Supervisor>);

/// Where the UI connects: the port and token the running daemon announced. Async so the file
/// reads run off the main thread.
#[tauri::command]
async fn daemon_connection() -> Result<DaemonConnection, String> {
    connection::read_connection(&connection::data_dir()).map_err(|error| error.to_string())
}

/// How the daemon's start is going, for the window's startup screen. A development daemon that runs
/// outside the app has no start for the shell to report.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
fn startup_status(sidecar: State<'_, Sidecar>) -> StartupStatus {
    sidecar.0.as_ref().map_or_else(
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
        .0
        .as_ref()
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
    if let Some(supervisor) = &sidecar.0 {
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

fn external_daemon() -> bool {
    std::env::var("TENDB_EXTERNAL_DAEMON").is_ok_and(|value| value == "1")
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
        .invoke_handler(tauri::generate_handler![
            daemon_connection,
            startup_status,
            open_sidecar_log,
            retry_daemon_start,
            update_tray,
            open_app_page,
            dictation::start_dictation,
            web_link::open_web_link,
            preview::open_preview,
            preview::drop_preview_picks,
            preview::flash_preview_pick,
            preview::preview_target,
            preview::add_pick,
            preview::remove_pick,
            preview::show_composer,
            preview::preview_dictation
        ])
        .setup(|app| {
            let items = tray::build(app.handle())?;
            app.manage(items);
            let supervisor = if external_daemon() {
                None
            } else {
                Some(Supervisor::start(
                    app.path().resource_dir()?,
                    connection::data_dir(),
                ))
            };
            app.manage(Sidecar(supervisor));
            app.manage(preview::Previews::default());
            Ok(())
        })
        .on_window_event(|window, event| {
            if preview::is_preview(window.label()) {
                // A preview closes for real; its picks already in a draft stay there.
                if let WindowEvent::Destroyed = event {
                    preview::forget(&window.state::<preview::Previews>(), window.label());
                }
                return;
            }
            // Closing the window keeps work running (spec §3); Quit is in the menu bar.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Err(error) = window.hide() {
                    eprintln!("10db: could not hide the window: {error}");
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("the 10db shell failed to start");

    app.run(|handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => tray::show_main_window(handle),
        RunEvent::Exit => {
            if let Some(supervisor) = &handle.state::<Sidecar>().0 {
                supervisor.stop();
            }
        }
        _ => {}
    });
}
