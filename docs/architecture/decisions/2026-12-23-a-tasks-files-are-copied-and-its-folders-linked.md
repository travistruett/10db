# A task's files are copied and its folders linked, and 10db never asks which

- **Date:** 2026-12-23

## Decision

A task has one way to be given something from its drawer: Add Files, or a drop or a paste anywhere in the window.
A file is copied to the task; a folder is linked and read where it is. In the app the button opens one Mac panel
that takes both; a browser window has the web picker, which takes files only. Nothing in the UI offers to link a
single file or to type a path, though the daemon still takes both, and a link made before stays and can be removed.

The panel is the shell's own command (`src-tauri/src/pick_files.rs`), because the dialog plugin's takes files or
folders and never both. The shell remembers what the panel returned and reads only those files, each once, so the
page can't use the command to read a path the builder did not pick.

## Why

The menu had Attach a Copy, Link a File, Link a Folder and Type a Path. The builder asked what a copy was, and why
a file and a folder needed two entries: the choice is about how 10db keeps the thing, which they have no reason to
know. A copy is right for a file, since it can't change or vanish under a run, and a link is right for a folder,
which can be large. The cost is that a browser window on another machine can't link a folder on the Mac.
