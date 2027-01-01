# A Preview's note is dictated through 10db, and its window says so

- **Date:** 2026-12-31
- **Amends:** `decisions/2026-11-25-a-preview-window-reaches-10db-only-through-five-checked-commands.md`, what
  `preview_dictation` does

## Decision

- The microphone in a Preview's note starts 10db's own recording (`dictation.rs`), and macOS Dictation only where that
  can't run or the window is in full screen, which hides the title. The page still has five commands:
  `preview_dictation` now takes what is asked (start, stop, save, cancel) and the page's number for the recording. A
  start works only while the window is in front, once every three seconds.
- The one recording has an owner, the window that started it, from the moment it is asked for. No other window stops or
  cancels it; a start in another window takes over, and the first keeps its words.
- The page hears the words as they come. In return the recording can't go unseen or go on alone: the window's title
  begins with "Listening", and the shell ends it, words kept, once the window has been out of front or in full screen
  for 2 seconds or no new word has come for 30. Leaving the page ends it at once. The shell tells recordings apart by
  its own mark, not the page's number, and ends one its window doesn't know of, so none goes on without the title.
- To be tidied up, the words go from the shell to the main window (`preview-heard`), which asks the project's account as
  the composer does and answers through `tidied_preview_words`, a command of the main window's alone. The text is what
  the shell heard: the page can't have 10db ask a model about text of its own.

## Why

- macOS Dictation got a fifth of the technical words right where 10db's gets half, and most once they are tidied.
- The page runs code an agent wrote and could already start macOS Dictation unasked and read what landed in its note. The
  aim is that it can do no more now. macOS Dictation shows a popup and ends by itself; 10db's recording shows only the
  menu bar's orange dot, so the title and the two limits stand in for those.
- The model spends the builder's plan, so a page must not choose what it is asked, nor how often: hence the shell's own
  text and the three seconds.

Turned down: recording in the main window and passing the words on (it would record for a window that isn't in front, and
the page would still get every word), and a sixth command for the page (one, with what is asked of it, checks everything
in one place).
