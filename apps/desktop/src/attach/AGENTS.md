# apps/desktop/src/attach

The one drop-and-attach kit. Every surface that takes files uses it: the chat and Workbench composers, the
Board's cards, the task drawer, New Task and a proposal's Inbox card. `onDrop` and `dataTransfer` appear only
here, in the Board's card dragging and in `shell/file-drop-guard.ts`; a new surface adds an adapter, never a
drag handler.

- `AttachTarget` wraps Mantine's `Dropzone` (react-dropzone), which owns the drag events, the hidden file
  input and the picker (`openRef`; a click or a key on the target never opens it). The kit adds paste
  (`pasted-files.ts`), which Dropzone lacks. A drop, a paste and a pick all end in `onFiles`, unchecked: the
  surface's adapter says what it takes, in its own words.
- With `area` the content column is the target (`Dropzone.FullScreen`, portalled into the frame's `drawerHost`) from the
  moment files are over the window: a veil and one card saying what becomes of them. A modal passes `overWindow`, since the
  column lies under it. It takes a paste wherever the cursor is; the children are drawn as they are. Without it the
  children are the target and show an `AttachOverlay` of their own.
- `boxless` gives the target no box (`display: contents`), for a parent that hands its children their height
  (the Board's columns). An element inside a target marked `data-attach-key` is a place of its own: its key
  comes back with the files (the Board marks each card's `li` with the task's id).
- A target that takes nothing sets `activateOnDrag` off and drops what arrives. It never passes `disabled` to
  Dropzone, which would mark every control inside it disabled.
- react-dropzone answers every drag over a target, so a text drag into a field inside one is stopped too.
- `useAttach(adapter)` holds the files on their way: a chip per file at once (`FileChip`, with `Progress`),
  sent one after another (`run-attach.ts`), a refused one leaving its reason for `AttachRefusals`. `AttachChip`
  is the chip for a file already kept: thumbnail or kind icon, name, size, Open and Remove.
- Each target's hidden input is named by `inputLabel`; targets that can be on screen together take different
  names, so a test finds the one it means.
