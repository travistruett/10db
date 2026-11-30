# Projects

## Icons

- A project's icon is a file under `<dataDir>/project-icons/`, named by the sha256 of its bytes plus the extension
  of its kind (`keepPicture` and `keptPicturePath` in `conversation/pictures.ts`: written to a temp file and renamed,
  mode 0600). The row holds only `{ sha256, mediaType }` in `projects.icon`, so project lists never carry bytes and
  the sha is the window's cache key.
- `checkProjectIcon` (`project-icon.ts`) is the one check at the upload boundary: the kind comes from the bytes
  alone (a whole PNG or JPEG by its header, a WebP by its size), never from the file name or the request's content
  type, and the bytes must be at most `PROJECT_ICON_MAX_BYTES`. Anything else is an `InvalidError` with
  `PROJECT_ICON_REFUSAL`, the sentence the window shows for its own check. No SVG: it can carry script.
- `createProjectIcons` (`project-icons.ts`) writes the file before the row, then removes the replaced file once no
  project's row names its sha (projects with the same picture share one file). A crash between the file and the row
  leaves one orphan file of at most the cap, which nothing reads.
- `GET /projects/:projectId/icon` answers the bytes with the stored kind, `private, no-cache` and `nosniff`. It is a
  render read (`screens/render-access.ts`), and a paired phone reaches it with its device token like every API route.
