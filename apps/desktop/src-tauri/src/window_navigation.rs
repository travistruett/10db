//! The main window's guard: it loads only 10db's own pages and opens no other window.
//!
//! The window holds the app's IPC bridge, so a renderer bug or an injected element must not load
//! another site in it. A refused `https:` address goes to the same native confirm as an agent's
//! link (`web_link`), one confirm at a time; any other refused address is only logged.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Config, Manager, WebviewWindowBuilder, Wry};
use url::Url;

use crate::web_link;

/// The main window's label, as `tauri.conf.json` names it.
pub const MAIN: &str = "main";

/// Where macOS serves the built pages (`frontendDist`) from.
const APP_ORIGIN: &str = "tauri://localhost";

/// What the main window does with an address it is asked to load.
#[derive(Debug, PartialEq, Eq)]
pub enum Navigation {
    Load,
    /// Refused in the window, and offered to the default browser after the builder confirms.
    OpenOutside(Url),
    Refuse,
}

/// The rule: `own` origins and `about:` (`about:blank`, a mockup's `about:srcdoc`) load; any other
/// `https:` address `web_link` accepts opens outside after a confirm; everything else is refused.
pub fn navigation(url: &Url, own: &[Url]) -> Navigation {
    // Compared part by part: the url crate gives `tauri:` an opaque origin, which never equals another.
    let is_own = own.iter().any(|origin| {
        url.scheme() == origin.scheme()
            && url.host_str() == origin.host_str()
            && url.port_or_known_default() == origin.port_or_known_default()
    });
    if is_own || url.scheme() == "about" {
        return Navigation::Load;
    }
    match web_link::web_link(url.as_str()) {
        Ok(link) => Navigation::OpenOutside(link),
        Err(_) => Navigation::Refuse,
    }
}

/// The origins the window loads: the app's, and the dev server's only in a dev build, since the
/// release config still names `devUrl`.
fn own_origins(config: &Config) -> Vec<Url> {
    let dev = config.build.dev_url.clone().filter(|_| tauri::is_dev());
    Url::parse(APP_ORIGIN).ok().into_iter().chain(dev).collect()
}

/// Clears the "a confirm is showing" flag when the confirm ends, however it ends.
struct Showing(Arc<AtomicBool>);

impl Drop for Showing {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// Asks to open `link` in the browser, unless a confirm from this guard is already showing, so a
/// script looping `window.open` can't stack dialogs. Never blocks: the handlers run on the main thread.
fn offer(app: &AppHandle, showing: &Arc<AtomicBool>, link: Url) {
    if showing.swap(true, Ordering::AcqRel) {
        eprintln!("10db: refused {link} in the window; a confirm is already showing");
        return;
    }
    let showing = Showing(Arc::clone(showing));
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _showing = showing;
        if let Err(error) = web_link::confirm_and_open(&app, &link).await {
            eprintln!("10db: could not open {link}: {error}");
        }
    });
}

/// Builds the main window from its `tauri.conf.json` entry, which sets `create: false` so the
/// window is made here, with the guard, rather than by Tauri without it.
///
/// # Errors
///
/// Fails if the config names no main window or the window can't be built.
pub fn build_main_window(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
        .ok_or("tauri.conf.json names no main window")?;
    guard(WebviewWindowBuilder::from_config(app, config)?, app).build()?;
    Ok(())
}

/// Attaches the guard to the main window's builder: a navigation loads only the window's own
/// origins, and every new window is denied.
fn guard<'a, M: Manager<Wry>>(
    builder: WebviewWindowBuilder<'a, Wry, M>,
    app: &AppHandle,
) -> WebviewWindowBuilder<'a, Wry, M> {
    let own = own_origins(app.config());
    let showing = Arc::new(AtomicBool::new(false));
    let (navigate_app, navigate_showing) = (app.clone(), Arc::clone(&showing));
    let (popup_app, popup_own) = (app.clone(), own.clone());
    builder
        .on_navigation(move |url| match navigation(url, &own) {
            Navigation::Load => true,
            Navigation::OpenOutside(link) => {
                offer(&navigate_app, &navigate_showing, link);
                false
            }
            Navigation::Refuse => {
                eprintln!("10db: refused to load {url} in the window");
                false
            }
        })
        .on_new_window(move |url, _features| {
            if let Navigation::OpenOutside(link) = navigation(&url, &popup_own) {
                offer(&popup_app, &showing, link);
            } else {
                eprintln!("10db: refused a new window for {url}");
            }
            NewWindowResponse::Deny
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_only_the_windows_own_origins() {
        let app = Url::parse(APP_ORIGIN).unwrap();
        let dev = Url::parse("http://localhost:1420").unwrap();
        let in_dev = [app.clone(), dev];
        let in_release = [app];
        let outside = || Navigation::OpenOutside(Url::parse("https://evil.example/a").unwrap());
        let cases: &[(&str, &str, &[Url], Navigation)] = &[
            (
                "the app's root",
                "tauri://localhost/",
                &in_release,
                Navigation::Load,
            ),
            (
                "an app route",
                "tauri://localhost/board?x=1",
                &in_release,
                Navigation::Load,
            ),
            (
                "the dev server in dev",
                "http://localhost:1420/src/main.tsx",
                &in_dev,
                Navigation::Load,
            ),
            ("about:blank", "about:blank", &in_release, Navigation::Load),
            (
                "a mockup's srcdoc",
                "about:srcdoc",
                &in_release,
                Navigation::Load,
            ),
            (
                "the dev server in release",
                "http://localhost:1420/",
                &in_release,
                Navigation::Refuse,
            ),
            (
                "another tauri host",
                "tauri://evil/",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "another port",
                "http://localhost:1421/",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "another loopback name",
                "http://127.0.0.1:1420/",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "http elsewhere",
                "http://evil.example/",
                &in_dev,
                Navigation::Refuse,
            ),
            ("file", "file:///etc/passwd", &in_dev, Navigation::Refuse),
            ("data", "data:text/html,x", &in_dev, Navigation::Refuse),
            (
                "javascript",
                "javascript:alert(1)",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "blob",
                "blob:tauri://localhost/x",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "https with a user name and password",
                "https://user:pw@evil.example/",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "https with a user name naming a host",
                "https://github.com@evil.example/",
                &in_dev,
                Navigation::Refuse,
            ),
            (
                "https elsewhere",
                "https://evil.example/a",
                &in_dev,
                outside(),
            ),
        ];
        for (name, raw, own, expected) in cases {
            let url = Url::parse(raw).unwrap();
            assert_eq!(&navigation(&url, own), expected, "{name}");
        }
    }
}
