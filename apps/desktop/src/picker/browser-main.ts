// The reviewer's picker entry, bundled into `review-picker.js`, which the review door serves after a
// one-line prefix that declares `__tendbReview`: the contract's version and the shell's origin. The page
// is a reviewer's, not the builder's, so none of the Preview window's picker (pill, note, dictation, crop)
// is built in. It starts when the script runs, not when the document has loaded: the door puts the tag first
// in the head, and a click made before the picker listens would reach the app.
//
// Every page of a link carries it, for the live-reload socket the app's framework opens; a link that takes no picks
// names no shell.

import { startBrowserPicker } from './browser-picker';
import { quietLiveReload } from './quiet-sockets';

declare const __tendbReview: { readonly v: number; readonly shellOrigin: string | null };

quietLiveReload();
if (__tendbReview.shellOrigin !== null) startBrowserPicker(__tendbReview.shellOrigin);
