// The reviewer's picker entry, bundled into `review-picker.js`, which the review door serves after a
// one-line prefix that declares `__tendbReview`: the contract's version and the shell's origin. The page
// is a reviewer's, not the builder's, so none of the Preview window's picker (pill, note, dictation, crop)
// is built in. It starts when the script runs, not when the document has loaded: the door puts the tag first
// in the head, and a click made before the picker listens would reach the app.

import { startBrowserPicker } from './browser-picker';

declare const __tendbReview: { readonly v: number; readonly shellOrigin: string };

startBrowserPicker(__tendbReview.shellOrigin);
