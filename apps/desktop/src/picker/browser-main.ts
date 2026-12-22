// The reviewer's picker entry, bundled into `review-picker.js`, which the review door serves after a
// one-line prefix that declares `__tendbReview`: the contract's version and the shell's origin. The page
// is a reviewer's, not the builder's, so none of the Preview window's picker (pill, note, dictation, crop)
// is built in. It starts when the script runs, not when the document has loaded: the door puts the tag first
// in the head, and a click made before the picker listens would reach the app.
//
// Every page of a link carries it, for the live-reload socket the app's framework opens and the address the app calls
// itself by; a link that takes no picks names no shell.

import { startBrowserPicker } from './browser-picker';
import { callHome } from './own-address';
import { quietLiveReload } from './quiet-sockets';

declare const __tendbReview: {
  readonly v: number;
  readonly shellOrigin: string | null;
  /** Every origin the app may call itself by on the builder's Mac. */
  readonly ownOrigins: readonly string[];
};

// The door put this script's tag where the app's framework expects its own first one, and compares them.
document.currentScript?.remove();
quietLiveReload();
callHome(__tendbReview.ownOrigins);
if (__tendbReview.shellOrigin !== null) startBrowserPicker(__tendbReview.shellOrigin);
