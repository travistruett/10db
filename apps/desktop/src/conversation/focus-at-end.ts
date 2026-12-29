/**
 * Focuses an input that was just drawn, with the caret after what it already holds: a field drawn with a draft in it
 * starts with its caret before the first letter.
 */
export function focusAtEnd(field: HTMLTextAreaElement | HTMLInputElement | null): void {
  if (field === null) return;
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}
