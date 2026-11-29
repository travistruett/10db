// The reviewer's picker talks to the review shell, the page that holds it in a frame, only by
// `postMessage`. Everything it sends goes to the shell's origin, never `*`; everything it takes must come
// from the parent window and that origin, and each field is checked here by hand: this script imports
// only types, so no zod ships to a reviewer's page. Outside a frame there is no shell and nothing happens.

import type { PickerMessage, REVIEW_V, ShellPickerMessage } from '@10db/contracts';

const V: typeof REVIEW_V = 1;
const ID = /^[a-z0-9]{6,24}$/;
/** A frame's id list is at most the eight picks a Send holds. */
const DROP_IDS_MAX = 8;

export interface ShellChannel {
  post(message: PickerMessage): void;
}

function readMessage(data: unknown): ShellPickerMessage | null {
  if (typeof data !== 'object' || data === null) return null;
  if (Reflect.get(data, 'v') !== V) return null;
  const kind: unknown = Reflect.get(data, 'kind');
  if (kind === 'select') {
    const on: unknown = Reflect.get(data, 'on');
    return typeof on === 'boolean' ? { v: V, kind, on } : null;
  }
  if (kind === 'drop') {
    const ids: unknown = Reflect.get(data, 'ids');
    if (!Array.isArray(ids) || ids.length > DROP_IDS_MAX) return null;
    const list: unknown[] = ids;
    const valid: string[] = [];
    for (const id of list) {
      if (typeof id !== 'string' || !ID.test(id)) return null;
      valid.push(id);
    }
    return { v: V, kind, ids: valid };
  }
  return null;
}

/** Null outside a frame. */
export function shellChannel(
  shellOrigin: string,
  onMessage: (message: ShellPickerMessage) => void,
): ShellChannel | null {
  const shell = window.parent;
  if (shell === window) return null;
  window.addEventListener('message', (event) => {
    if (event.source !== shell || event.origin !== shellOrigin) return;
    const message = readMessage(event.data);
    if (message !== null) onMessage(message);
  });
  return {
    post: (message) => {
      shell.postMessage(message, shellOrigin);
    },
  };
}
