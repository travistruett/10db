//! Dictation in a preview's note. The page may ask for 10db's one recording while its window is in front,
//! as it may for macOS Dictation, and hears the words as they come. What it can't do is keep that quiet:
//! the window's title says it is listening, and the recording ends by itself once the builder has left the
//! window or stopped talking, once the title is hidden by full screen, or once the window doesn't know of
//! it. To be tidied, the words go to the main window as the shell heard them, never as the page says them.
//!
//! The events come on the thread that reads the helper. It never waits for the main thread, which may be
//! waiting for a lock of its own: each event is posted there, and what it does to the page is done there.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, Webview, WebviewWindow};

use super::{LABEL_PREFIX, MAIN, Preview, Previews, address, checked, valid_id};
use crate::dictation::{self, Dictation, Go, OnEvent, Started};
use crate::dictation_helper::DictationEvent;
use crate::pick_rules;

/// The least time between two recordings a window starts, so a page can't keep restarting one.
const START_EVERY: Duration = Duration::from_secs(3);
/// How long a recording goes on in a window nobody attends to, and with no new word.
const AWAY_MAX: Duration = Duration::from_secs(2);
const SILENT_MAX: Duration = Duration::from_secs(30);

/// What a preview's window has to do with dictation.
#[derive(Default)]
pub struct InWindow {
    /// What its page asked for and hasn't ended, the newest last.
    takes: Vec<Take>,
    last_start: Option<Instant>,
    /// The recordings whose words the main window is having tidied for the page that is there now.
    tidying: Vec<u32>,
}

/// One recording. The page names it by a number of its own choosing, so the shell knows its events by
/// when it began.
struct Take {
    id: u32,
    begun: Instant,
    listening: bool,
    /// Since when its window is unattended, as seen with its last event.
    away_since: Option<Instant>,
    /// The builder pressed Stop, so the words are worth the model's tidy-up; else only the project's
    /// names are spelled.
    tidy: bool,
}

impl InWindow {
    /// Notes a recording the page asks for, unless it has just started one or has one of that number.
    fn begin(&mut self, id: u32, now: Instant) -> Result<(), &'static str> {
        if self
            .last_start
            .is_some_and(|last| now.duration_since(last) < START_EVERY)
        {
            return Err("dictation was just started");
        }
        if self.takes.iter().any(|take| take.id == id) {
            return Err("that recording has not ended");
        }
        self.last_start = Some(now);
        self.takes.push(Take {
            id,
            begun: now,
            listening: false,
            away_since: None,
            tidy: false,
        });
        Ok(())
    }

    fn position(&self, begun: Instant) -> Option<usize> {
        self.takes.iter().position(|take| take.begun == begun)
    }
}

/// The window's title, which says when it is listening.
pub(super) fn title(preview: &Preview) -> String {
    let listening = preview.dictation.takes.iter().any(|take| take.listening);
    let says = if listening { "Listening · " } else { "" };
    format!("{says}{} · Mark Up", preview.page_label)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Ask {
    Start,
    /// Finish, then have the words tidied up.
    Stop,
    /// Finish as the note is saved, with only the project's names spelled.
    Save,
    /// Drop the words.
    Cancel,
}

/// Whether the builder is at a preview's window with its title in view, which full screen hides.
fn attended(window: &WebviewWindow) -> bool {
    window.is_focused().unwrap_or(false) && !window.is_fullscreen().unwrap_or(true)
}

/// Records in the note the builder is writing, or ends that. `take` is the page's number for the
/// recording, which its events carry. A start answers whether 10db records or macOS Dictation was
/// started instead, as it is in full screen, where its own popup shows. It works only while the preview
/// is in front, so the page can't record in a window the builder isn't using, and at most once every
/// three seconds; a page can still start it unasked then.
#[tauri::command]
pub async fn preview_dictation(
    app: AppHandle,
    webview: Webview,
    previews: State<'_, Previews>,
    ask: Ask,
    take: u32,
) -> Result<Option<Started>, String> {
    if ask == Ask::Start {
        return start(&app, &webview, &previews, take).await.map(Some);
    }
    let url = address(&webview).map_err(|r| r.to_string())?;
    let newest = {
        let mut map = previews.windows.lock().map_err(|e| e.to_string())?;
        let preview = checked(&mut map, webview.label(), &url).map_err(|r| r.to_string())?;
        // It has ended by itself meanwhile.
        let takes = &preview.dictation.takes;
        let Some(at) = takes.iter().position(|other| other.id == take) else {
            return Ok(None);
        };
        let newest = at + 1 == preview.dictation.takes.len();
        if ask != Ask::Cancel {
            preview.dictation.takes[at].tidy = ask == Ask::Stop;
        }
        newest
    };
    // An older one is already being stopped, by the start of the one after it.
    if newest && ask != Ask::Cancel {
        app.state::<Dictation>().stop(webview.label());
    }
    if ask == Ask::Cancel {
        if newest {
            app.state::<Dictation>().cancel(webview.label());
        }
        forget(&app, webview.label(), |other| other.id == take);
    }
    Ok(None)
}

async fn start(
    app: &AppHandle,
    webview: &Webview,
    previews: &Previews,
    take: u32,
) -> Result<Started, String> {
    let label = webview.label();
    if !webview.window().is_focused().unwrap_or(false) {
        return Err("the preview is not in front".into());
    }
    let url = address(webview).map_err(|r| r.to_string())?;
    let begun = Instant::now();
    {
        let mut map = previews.windows.lock().map_err(|e| e.to_string())?;
        let preview = checked(&mut map, label, &url).map_err(|r| r.to_string())?;
        preview.dictation.begin(take, begun)?;
    }
    let started = if webview.window().is_fullscreen().unwrap_or(true) {
        Ok(Started::System)
    } else {
        dictation::start(app, label, to_page(app.clone(), label.to_owned(), begun)).await
    };
    if !matches!(started, Ok(Started::Recording)) {
        forget(app, label, |other| other.begun == begun);
    }
    if matches!(started, Ok(Started::System)) {
        // Checked again where it runs: `startDictation:` goes to whichever window is key by then, and
        // the page could have brought 10db's main window forward in between.
        let window = webview.window();
        app.run_on_main_thread(move || {
            if window.is_focused().unwrap_or(false) {
                dictation::send_start_dictation();
            }
        })
        .map_err(|error| error.to_string())?;
    }
    started
}

/// Passes a recording's events on to the page, and ends it once nobody is speaking to it or its window
/// doesn't know of it, since the title then doesn't say it is listening.
fn to_page(app: AppHandle, label: String, begun: Instant) -> OnEvent {
    let mut attention = Attention::default();
    Box::new(move |event| {
        let go = match app.state::<Previews>().windows.lock() {
            Ok(map) => {
                let window = map.get(&label).map(|preview| &preview.dictation);
                attention.after(&event, begun, window, Instant::now())
            }
            Err(_) => Go::Stop,
        };
        let (page, to) = (app.clone(), label.clone());
        if let Err(error) = app.run_on_main_thread(move || pass_on(&page, &to, begun, &event)) {
            eprintln!("10db: could not pass on a dictation event: {error}");
        }
        go
    })
}

/// Whether anyone is still speaking to a recording. The helper reports the level with every bit of sound,
/// silence included, so its events are clock enough.
#[derive(Default)]
struct Attention {
    listening_since: Option<Instant>,
    words: String,
    last_word: Option<Instant>,
    stopped: bool,
}

impl Attention {
    fn after(
        &mut self,
        event: &DictationEvent,
        begun: Instant,
        window: Option<&InWindow>,
        now: Instant,
    ) -> Go {
        let Some(take) =
            window.and_then(|window| window.position(begun).map(|at| &window.takes[at]))
        else {
            return self.stop();
        };
        match event {
            DictationEvent::Listening | DictationEvent::Level { .. } => {}
            DictationEvent::Words { text } => {
                if *text != self.words {
                    self.words.clone_from(text);
                    self.last_word = Some(now);
                }
            }
            DictationEvent::Preparing { .. }
            | DictationEvent::Done { .. }
            | DictationEvent::Failed { .. } => return Go::On,
        }
        let since = *self.listening_since.get_or_insert(now);
        let silent = now.duration_since(self.last_word.unwrap_or(since)) > SILENT_MAX;
        // The microphone's own question may have taken the front before there was anything to hear.
        let away = take
            .away_since
            .is_some_and(|left| now.duration_since(left.max(since)) > AWAY_MAX);
        if silent || away { self.stop() } else { Go::On }
    }

    /// Once is enough.
    fn stop(&mut self) -> Go {
        if std::mem::replace(&mut self.stopped, true) {
            Go::On
        } else {
            Go::Stop
        }
    }
}

/// What a recording heard, for the main window to have tidied up.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Heard<'a> {
    project_id: &'a str,
    take: u32,
    text: &'a str,
    tidy: bool,
}

/// Hands one event to the page that asked for the recording. On the main thread.
fn pass_on(app: &AppHandle, label: &str, begun: Instant, event: &DictationEvent) {
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let url = window.url();
    // Asked with every event: a window can leave the front between the start's check of it and its note.
    let attended = attended(&window);
    let words = match event {
        DictationEvent::Done { text } if !text.trim().is_empty() => Some(text.as_str()),
        _ => None,
    };
    let (project_id, take, tidy, retitled, on_page) = {
        let previews = app.state::<Previews>();
        let Ok(mut map) = previews.windows.lock() else {
            return;
        };
        // One that is not there was cancelled, or its page has been left.
        let Some(preview) = map.get_mut(label) else {
            return;
        };
        let Some(at) = preview.dictation.position(begun) else {
            return;
        };
        let on_page = url.is_ok_and(|url| pick_rules::same_origin(&url, &preview.origin));
        let Take { id, tidy, .. } = preview.dictation.takes[at];
        let before = title(preview);
        if event.is_last() {
            preview.dictation.takes.remove(at);
            if on_page && words.is_some() {
                preview.dictation.tidying.push(id);
            }
        } else {
            let take = &mut preview.dictation.takes[at];
            take.listening |= !matches!(event, DictationEvent::Preparing { .. });
            take.away_since = if attended {
                None
            } else {
                take.away_since.or_else(|| Some(Instant::now()))
            };
        }
        let after = title(preview);
        (
            preview.project_id.clone(),
            id,
            tidy,
            (before != after).then_some(after),
            on_page,
        )
    };
    if let Some(title) = retitled {
        let _ = window.set_title(&title);
    }
    if !on_page {
        return;
    }
    let args = serde_json::json!([take, event]);
    let told = window.eval(format!("window.__tendbPicker?.heard(...{args});"));
    let asked = words.map_or(Ok(()), |text| {
        app.emit_to(
            MAIN,
            "preview-heard",
            Heard {
                project_id: &project_id,
                take,
                text,
                tidy,
            },
        )
    });
    if let Err(error) = told.and(asked) {
        eprintln!("10db: could not pass on a dictation event: {error}");
    }
}

/// Forgets recordings of a window's page, which hears no more of them, and says so in the title.
fn forget(app: &AppHandle, label: &str, which: impl Fn(&Take) -> bool) {
    if let Ok(mut map) = app.state::<Previews>().windows.lock()
        && let Some(preview) = map.get_mut(label)
    {
        preview.dictation.takes.retain(|take| !which(take));
    }
    // Said on the main thread, as it stands by then: a later recording may have set the title meanwhile.
    let (to, label) = (app.clone(), label.to_owned());
    let _ = app.run_on_main_thread(move || {
        let says = to
            .state::<Previews>()
            .windows
            .lock()
            .ok()
            .and_then(|map| map.get(&label).map(title));
        if let (Some(title), Some(window)) = (says, to.get_webview_window(&label)) {
            let _ = window.set_title(&title);
        }
    });
}

/// Drops whatever a preview records: its page is being left, or its window is gone.
pub fn end(app: &AppHandle, label: &str) {
    app.state::<Dictation>().cancel(label);
    forget(app, label, |_| true);
    if let Ok(mut map) = app.state::<Previews>().windows.lock()
        && let Some(preview) = map.get_mut(label)
    {
        preview.dictation.tidying.clear();
    }
}

/// The main window's answer to `preview-heard`: the words with the project's names spelled, and tidied up
/// if that was asked for; none when nothing came of it.
#[allow(clippy::needless_pass_by_value)]
#[tauri::command]
pub fn tidied_preview_words(
    app: AppHandle,
    previews: State<'_, Previews>,
    project_id: String,
    take: u32,
    words: Option<String>,
) -> Result<(), String> {
    if !valid_id(&project_id, "prj") {
        return Err("not a project of 10db".into());
    }
    let label = format!("{LABEL_PREFIX}{project_id}");
    let Some(window) = app.get_webview_window(&label) else {
        return Ok(());
    };
    let url = window.url().map_err(|e| e.to_string())?;
    {
        let mut map = previews.windows.lock().map_err(|e| e.to_string())?;
        let Some(preview) = map.get_mut(&label) else {
            return Ok(());
        };
        // A page loaded since gets none of it, whatever number it gives its own recordings.
        let tidying = &mut preview.dictation.tidying;
        let Some(at) = tidying.iter().position(|waiting| *waiting == take) else {
            return Ok(());
        };
        tidying.remove(at);
        if !pick_rules::same_origin(&url, &preview.origin) {
            return Ok(());
        }
    }
    let args = serde_json::json!([take, words]);
    window
        .eval(format!("window.__tendbPicker?.tidied(...{args});"))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Answers when, in seconds, a recording that speaks at `words` and is out of front from `left` is
    /// told to stop, asked every half second for a minute.
    fn stops_at(words: &[u64], left: Option<u64>) -> Vec<u64> {
        let start = Instant::now();
        let (mut attention, mut window) = (Attention::default(), InWindow::default());
        window.begin(1, start).expect("the first");
        let at = |half: u64| start + Duration::from_millis(half * 500);
        (0..120)
            .filter(|half| {
                let said = words.iter().filter(|word| **word * 2 <= *half).count();
                let event = DictationEvent::Words {
                    text: "word ".repeat(said),
                };
                window.takes[0].away_since = left
                    .map(|left| at(left * 2))
                    .filter(|left| *left <= at(*half));
                attention.after(&event, start, Some(&window), at(*half)) == Go::Stop
            })
            .map(|half| half / 2)
            .collect()
    }

    #[test]
    fn a_recording_nobody_attends_to_is_stopped_once() {
        assert_eq!(stops_at(&[], None), [30], "nothing was ever said");
        assert_eq!(stops_at(&[5, 20], None), [50], "the last word was at 20");
        assert_eq!(
            stops_at(&[5, 9], Some(10)),
            [12],
            "the window was left at 10"
        );
        // The microphone's own question had the front before there was anything to hear.
        let (asked, mut window) = (Instant::now(), InWindow::default());
        window.begin(1, asked).expect("the first");
        window.takes[0].away_since = Some(asked);
        let heard = asked + Duration::from_secs(20);
        assert_eq!(
            Attention::default().after(&DictationEvent::Listening, asked, Some(&window), heard),
            Go::On
        );
    }

    #[test]
    fn a_recording_its_window_does_not_name_is_stopped() {
        let (first, mut window) = (Instant::now(), InWindow::default());
        let second = first + Duration::from_secs(5);
        window.begin(1, first).expect("the first");
        assert!(window.begin(1, second).is_err(), "its number is in use");
        window.takes.clear();
        window.begin(1, second).expect("the first is forgotten");
        let level = DictationEvent::Level { value: 0.5 };
        let hears = |begun| Attention::default().after(&level, begun, Some(&window), second);
        assert_eq!(hears(first), Go::Stop);
        assert_eq!(hears(second), Go::On);
    }
}
