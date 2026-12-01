/**
 * The files a paste carries. A screenshot pastes as a file with no text; a copy that carries text too is
 * pasted as text, so it answers none.
 */
export function pastedFiles(clipboard: DataTransfer | null): File[] {
  return clipboard?.getData('text') === '' ? [...clipboard.files] : [];
}
