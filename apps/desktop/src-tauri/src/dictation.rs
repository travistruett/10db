//! Turning speech into text in the focused field: through 10db's dictation helper
//! (`dictation_helper.rs`), one recording at a time, or where that can't run, macOS Dictation.
//!
//! For macOS Dictation the UI focuses its input first; the shell then sends `startDictation:` down
//! the responder chain from the application, which reaches the focused field. That needs no
//! Accessibility permission, unlike synthesizing the fn-fn shortcut.

use std::io::Write;
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use crate::dictation_helper::{self, DictationEvent, Failure, Helper, Unavailable};

/// How long a new recording waits for the last event of the one it stops.
const LAST_EVENT_WITHIN: Duration = Duration::from_secs(3);

/// The one recording, and whether a helper is worth opening again.
#[derive(Default)]
pub struct Dictation {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Counts the starts and cancels, so a helper that answers after a later one is let go.
    turn: u64,
    unavailable: bool,
    running: Option<Recording>,
}

struct Recording {
    socket: UnixStream,
    cancelled: Arc<AtomicBool>,
    /// Disconnects once the helper's last event has been passed on.
    ended: Receiver<()>,
}

impl Recording {
    fn say(&mut self, command: &str) {
        // A helper that has gone needs no telling; the thread reading it reports that.
        let _ = writeln!(self.socket, "{{\"type\":\"{command}\"}}");
    }

    /// Closes the socket, on which the helper exits, and passes nothing more on.
    fn cancel(self) {
        self.cancelled.store(true, Ordering::SeqCst);
        let _ = self.socket.shutdown(Shutdown::Both);
    }
}

impl Dictation {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Finishes the recording, keeping its words: its `done` follows. One still being set up is
    /// dropped instead.
    pub fn stop(&self) {
        let mut state = self.state();
        match &mut state.running {
            Some(recording) => recording.say("stop"),
            None => state.turn += 1,
        }
    }

    /// Ends the recording and drops its words: no event follows.
    pub fn cancel(&self) {
        let mut state = self.state();
        state.turn += 1;
        if let Some(recording) = state.running.take() {
            recording.cancel();
        }
    }

    /// Stops the recording that runs, if any, and records with a new helper. Blocks.
    fn start(&self, helper: Option<PathBuf>, on_event: Channel<DictationEvent>) -> Started {
        let (turn, running, unavailable) = {
            let mut state = self.state();
            state.turn += 1;
            (state.turn, state.running.take(), state.unavailable)
        };
        if let Some(mut recording) = running {
            recording.say("stop");
            if recording.ended.recv_timeout(LAST_EVENT_WITHIN) == Err(RecvTimeoutError::Timeout) {
                recording.cancel();
            }
        }
        let opened = helper
            .filter(|_| !unavailable)
            .map_or(Err(Unavailable::Settled), |path| {
                dictation_helper::open(&path)
            });
        let mut state = self.state();
        if matches!(opened, Err(Unavailable::Settled)) {
            state.unavailable = true;
        }
        // Stopped, cancelled or overtaken meanwhile: a helper is let go by closing its socket, and
        // macOS Dictation would start in whatever field has the focus by now.
        if state.turn != turn {
            drop(state);
            let nothing = DictationEvent::Done {
                text: String::new(),
            };
            pass_on(&on_event, nothing);
            return Started::Recording;
        }
        match opened {
            Ok(helper) => {
                state.running = Some(record(helper, on_event));
                Started::Recording
            }
            Err(_) => Started::System,
        }
    }
}

fn pass_on(on_event: &Channel<DictationEvent>, event: DictationEvent) {
    if let Err(error) = on_event.send(event) {
        eprintln!("10db: could not pass on a dictation event: {error}");
    }
}

/// Asks a ready helper to record and passes its events on.
fn record(helper: Helper, on_event: Channel<DictationEvent>) -> Recording {
    let Helper { socket, mut events } = helper;
    let cancelled = Arc::new(AtomicBool::new(false));
    let (passed_on, ended) = mpsc::channel::<()>();
    let mut recording = Recording {
        socket,
        cancelled: Arc::clone(&cancelled),
        ended,
    };
    recording.say("record");
    thread::spawn(move || {
        let _passed_on = passed_on;
        loop {
            let event =
                dictation_helper::read_event(&mut events).unwrap_or(DictationEvent::Failed {
                    code: Failure::Helper,
                });
            if cancelled.load(Ordering::SeqCst) {
                return;
            }
            let last = event.is_last();
            pass_on(&on_event, event);
            if last {
                // Anything the helper still sends is unwanted, and one that stays is let go.
                let _ = events.get_ref().shutdown(Shutdown::Both);
                return;
            }
        }
    });
    recording
}

/// The helper in the app's own bundle. A dev build is told where its own is.
fn helper_app(app: &AppHandle) -> Option<PathBuf> {
    if tauri::is_dev() {
        return std::env::var_os("TENDB_DICTATION_HELPER").map(PathBuf::from);
    }
    let resources = app.path().resource_dir().ok()?;
    Some(resources.parent()?.join("Helpers/10db Dictation.app"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Started {
    /// The helper records, and events follow.
    Recording,
    /// macOS Dictation was started instead.
    System,
}

#[tauri::command]
pub async fn dictation_start(
    app: AppHandle,
    on_event: Channel<DictationEvent>,
) -> Result<Started, String> {
    let handle = app.clone();
    let started = tauri::async_runtime::spawn_blocking(move || {
        handle
            .state::<Dictation>()
            .start(helper_app(&handle), on_event)
    })
    .await
    .map_err(|error| error.to_string())?;
    if started == Started::System {
        app.run_on_main_thread(send_start_dictation)
            .map_err(|error| error.to_string())?;
    }
    Ok(started)
}

// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn dictation_stop(app: AppHandle) {
    app.state::<Dictation>().stop();
}

// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn dictation_cancel(app: AppHandle) {
    app.state::<Dictation>().cancel();
}

/// Asks the focused responder to start dictation. A no-op where there is no such responder chain.
// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn start_dictation(app: tauri::AppHandle) -> Result<(), String> {
    app.run_on_main_thread(send_start_dictation)
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
// The one call into AppKit the shell makes; `sendAction:to:from:` is unsafe only because its
// selector is unchecked, and `startDictation:` is the selector AppKit's own Edit menu sends.
#[allow(unsafe_code)]
pub(crate) fn send_start_dictation() {
    use objc2::{MainThreadMarker, sel};
    use objc2_app_kit::NSApplication;

    let Some(main_thread) = MainThreadMarker::new() else {
        return;
    };
    let application = NSApplication::sharedApplication(main_thread);
    // SAFETY: `startDictation:` takes one optional sender and no other argument, and a nil target
    // sends it to the first responder that implements it.
    unsafe {
        application.sendAction_to_from(sel!(startDictation:), None, None);
    }
}
