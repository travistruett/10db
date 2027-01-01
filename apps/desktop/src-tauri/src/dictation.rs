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
use tauri::{AppHandle, Manager, Webview};

use crate::dictation_helper::{self, DictationEvent, Failure, Helper, Unavailable};

/// How long the last event of a recording that is stopped may take.
const LAST_EVENT_WITHIN: Duration = Duration::from_secs(3);

/// What takes a recording's events, on the thread that reads its helper, and says whether it goes on.
pub type OnEvent = Box<dyn FnMut(DictationEvent) -> Go + Send>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Go {
    On,
    /// Finish, keeping the words, as `Dictation::stop` does.
    Stop,
}

/// The one recording, and whether a helper is worth opening again.
#[derive(Default)]
pub struct Dictation {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Counts the starts and cancels, so a helper that answers after a later one is let go.
    turn: u64,
    /// The label of the window that started last: the recording, running or still being set up, is its
    /// own, and no other window ends it.
    owner: String,
    unavailable: bool,
    running: Option<Recording>,
}

impl State {
    /// Makes a new recording the window's, before there is one, and answers its turn.
    fn begin(&mut self, owner: &str) -> u64 {
        self.turn += 1;
        owner.clone_into(&mut self.owner);
        self.turn
    }
}

struct Recording {
    socket: UnixStream,
    cancelled: Arc<AtomicBool>,
    /// Disconnects once the helper's last event has been passed on.
    ended: Receiver<()>,
}

/// Sends a helper one command, whole, since two threads may each have one to send.
fn say(mut socket: &UnixStream, command: &str) {
    // A helper that has gone needs no telling; the thread reading it reports that.
    let _ = socket.write_all(format!("{{\"type\":\"{command}\"}}\n").as_bytes());
}

impl Recording {
    /// Closes the socket, on which the helper exits. Its last event is then a failure.
    fn let_go(&self) {
        let _ = self.socket.shutdown(Shutdown::Both);
    }

    /// Lets the helper go and passes nothing more on.
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.let_go();
    }
}

impl Dictation {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Finishes the window's recording, keeping its words: its `done` follows. One still being set up
    /// is dropped instead.
    pub fn stop(&self, owner: &str) {
        let mut state = self.state();
        if state.owner != owner {
            return;
        }
        match &state.running {
            Some(recording) => say(&recording.socket, "stop"),
            None => state.turn += 1,
        }
    }

    /// Ends the window's recording and drops its words: no event follows.
    pub fn cancel(&self, owner: &str) {
        let mut state = self.state();
        if state.owner == owner {
            Self::drop_words(&mut state);
        }
    }

    /// Ends whatever records, whichever window's it is, as 10db quits.
    pub fn quit(&self) {
        Self::drop_words(&mut self.state());
    }

    fn drop_words(state: &mut State) {
        state.turn += 1;
        if let Some(recording) = state.running.take() {
            recording.cancel();
        }
    }

    /// Stops the recording that runs, if any, and records for the window with a new helper. Blocks.
    fn start(&self, owner: &str, helper: Option<PathBuf>, mut on_event: OnEvent) -> Started {
        let (turn, running, unavailable) = {
            let mut state = self.state();
            (state.begin(owner), state.running.take(), state.unavailable)
        };
        if let Some(recording) = running {
            say(&recording.socket, "stop");
            if recording.ended.recv_timeout(LAST_EVENT_WITHIN) == Err(RecvTimeoutError::Timeout) {
                recording.let_go();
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
            on_event(DictationEvent::Done {
                text: String::new(),
            });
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

/// Asks a ready helper to record and passes its events on. Unless it is cancelled, a last one comes once the
/// recording has ended or its helper has gone.
fn record(helper: Helper, mut on_event: OnEvent) -> Recording {
    let Helper { socket, mut events } = helper;
    let cancelled = Arc::new(AtomicBool::new(false));
    let (passed_on, ended) = mpsc::channel::<()>();
    let recording = Recording {
        socket,
        cancelled: Arc::clone(&cancelled),
        ended,
    };
    say(&recording.socket, "record");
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
            let go = on_event(event);
            if last {
                // Anything the helper still sends is unwanted, and one that stays is let go.
                let _ = events.get_ref().shutdown(Shutdown::Both);
                return;
            }
            if go == Go::Stop {
                // Nobody waits for this end, so a helper that says no more is not waited for either.
                let _ = events.get_ref().set_read_timeout(Some(LAST_EVENT_WITHIN));
                say(events.get_ref(), "stop");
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

/// Records for a window, or answers that macOS Dictation has to be started. The wait for the helper is
/// off the main thread.
pub async fn start(app: &AppHandle, owner: &str, on_event: OnEvent) -> Result<Started, String> {
    let (app, owner) = (app.clone(), owner.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Dictation>()
            .start(&owner, helper_app(&app), on_event)
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn dictation_start(
    app: AppHandle,
    webview: Webview,
    on_event: Channel<DictationEvent>,
) -> Result<Started, String> {
    let pass_on: OnEvent = Box::new(move |event| {
        if let Err(error) = on_event.send(event) {
            eprintln!("10db: could not pass on a dictation event: {error}");
        }
        Go::On
    });
    let started = start(&app, webview.label(), pass_on).await?;
    if started == Started::System {
        app.run_on_main_thread(send_start_dictation)
            .map_err(|error| error.to_string())?;
    }
    Ok(started)
}

// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn dictation_stop(webview: Webview) {
    webview.state::<Dictation>().stop(webview.label());
}

// Tauri hands command arguments over by value.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn dictation_cancel(webview: Webview) {
    webview.state::<Dictation>().cancel(webview.label());
}

/// Asks the focused responder to start dictation. A no-op where there is no such responder chain.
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

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader};

    use super::*;

    #[test]
    fn a_window_never_ends_another_windows_recording() {
        let dictation = Dictation::default();
        let turn = dictation.state().begin("main");
        dictation.stop("preview-a");
        dictation.cancel("preview-a");
        assert_eq!(
            dictation.state().turn,
            turn,
            "one being set up was given up"
        );

        let (socket, helper) = UnixStream::pair().expect("a pair of sockets");
        let events = BufReader::new(socket.try_clone().expect("the socket again"));
        dictation.state().running = Some(record(Helper { socket, events }, Box::new(|_| Go::On)));
        dictation.stop("preview-a");
        dictation.cancel("preview-a");
        let mut said = BufReader::new(helper).lines().map_while(Result::ok);
        assert_eq!(said.next().as_deref(), Some(r#"{"type":"record"}"#));
        dictation.cancel("main");
        assert_eq!(said.next(), None, "another window's stop was sent");
    }

    #[test]
    fn a_recording_told_to_go_on_no_longer_stops_its_helper() {
        let (socket, helper) = UnixStream::pair().expect("a pair of sockets");
        let events = BufReader::new(socket.try_clone().expect("the socket again"));
        // What is never said fails the test rather than hanging it.
        let within = Some(LAST_EVENT_WITHIN);
        helper.set_read_timeout(within).expect("a deadline");
        let recording = record(Helper { socket, events }, Box::new(|_| Go::Stop));
        say(&helper, "listening");
        let mut said = BufReader::new(&helper).lines().map_while(Result::ok);
        assert_eq!(said.next().as_deref(), Some(r#"{"type":"record"}"#));
        assert_eq!(said.next().as_deref(), Some(r#"{"type":"stop"}"#));
        recording.cancel();
    }
}
