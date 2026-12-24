//! The Mac's open panel for adding files and folders to a task, both from one panel.
//!
//! The dialog plugin's panel takes files or folders, never both, and names only paths, while the
//! daemon can't read the folders macOS keeps from it (Downloads, Desktop, Documents). So the shell
//! opens the panel itself, and reads a picked file for the window. It reads only what the builder
//! picked in the panel, each once, so a script in the webview can name no other path.

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use tauri::ipc::Response;

/// The files the builder last picked and the window has not read yet.
#[derive(Default)]
pub struct PickedFiles(Mutex<Vec<PathBuf>>);

/// One thing picked in the panel, as the window shows it.
#[derive(serde::Serialize)]
pub struct Picked {
    path: String,
    name: String,
    folder: bool,
    size: u64,
}

/// Opens the panel and waits for what is chosen in it: nothing when the builder cancels.
#[cfg(target_os = "macos")]
async fn chosen_in_panel(app: &tauri::AppHandle) -> Result<Vec<PathBuf>, String> {
    let (answer, answered) = std::sync::mpsc::channel();
    // AppKit opens a panel on the main thread only; its answer is waited for off it.
    app.run_on_main_thread(move || {
        let panel = rfd::AsyncFileDialog::new()
            .set_title("Add files or folders")
            .pick_files_or_folders();
        std::thread::spawn(move || {
            let chosen = tauri::async_runtime::block_on(panel).unwrap_or_default();
            let paths: Vec<PathBuf> = chosen.iter().map(|f| f.path().to_path_buf()).collect();
            // The receiver waits until this answer, so the send cannot fail.
            let _ = answer.send(paths);
        });
    })
    .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || answered.recv().unwrap_or_default())
        .await
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "macos"))]
async fn chosen_in_panel(_app: &tauri::AppHandle) -> Result<Vec<PathBuf>, String> {
    Err("There is no Mac panel here.".to_owned())
}

/// Opens the panel and answers what was picked. What an earlier panel left unread can't be read from here on.
#[tauri::command]
pub async fn pick_files_or_folders(
    app: tauri::AppHandle,
    files: tauri::State<'_, PickedFiles>,
) -> Result<Vec<Picked>, String> {
    files.replace(Vec::new());
    let paths = chosen_in_panel(&app).await?;
    let mut picked = Vec::with_capacity(paths.len());
    let mut readable = Vec::new();
    for path in paths {
        let Some(shown) = path.to_str().map(str::to_owned) else {
            return Err(format!("{}: its name is not text", path.display()));
        };
        let info = std::fs::metadata(&path).map_err(|error| format!("{shown}: {error}"))?;
        let name = path
            .file_name()
            .map_or_else(|| shown.clone(), |name| name.to_string_lossy().into_owned());
        picked.push(Picked {
            path: shown,
            name,
            folder: info.is_dir(),
            size: info.len(),
        });
        if info.is_file() {
            readable.push(path);
        }
    }
    files.replace(readable);
    Ok(picked)
}

/// The bytes of a file the builder picked. A path that was not picked, or was read already, is refused.
#[tauri::command]
pub async fn read_picked_file(
    files: tauri::State<'_, PickedFiles>,
    path: String,
) -> Result<Response, String> {
    let taken = files
        .take(&path)
        .ok_or_else(|| format!("{path}: not a file you picked"))?;
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(taken))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("{path}: {error}"))?;
    Ok(Response::new(bytes))
}

impl PickedFiles {
    fn replace(&self, files: Vec<PathBuf>) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = files;
    }

    /// Takes a picked file off the list, so it is read once; none when it is not on it.
    fn take(&self, path: &str) -> Option<PathBuf> {
        let mut files = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let at = files.iter().position(|file| file.to_str() == Some(path))?;
        Some(files.swap_remove(at))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_what_was_picked_and_only_once() {
        let files = PickedFiles(Mutex::new(vec![PathBuf::from("/picked/spec.md")]));
        assert_eq!(files.take("/etc/passwd"), None);
        assert_eq!(files.take("/picked/../picked/spec.md"), None);
        assert_eq!(
            files.take("/picked/spec.md"),
            Some(PathBuf::from("/picked/spec.md"))
        );
        assert_eq!(files.take("/picked/spec.md"), None);
    }
}
