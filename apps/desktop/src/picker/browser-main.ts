// The reviewer's picker entry, bundled into `review-picker.js`, which the review door serves after a
// one-line prefix that declares `__tendbReview`: the contract's version and the shell's origin. The page
// is a reviewer's, not the builder's, so none of the Preview window's picker (pill, note, dictation, crop)
// is built in.

import { startBrowserPicker } from './browser-picker';

declare const __tendbReview: { readonly v: number; readonly shellOrigin: string };

const start = () => {
  startBrowserPicker(__tendbReview.shellOrigin);
};
if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
