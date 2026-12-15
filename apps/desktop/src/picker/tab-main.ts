// The browser-tab picker's entry, bundled into `tab-picker.js`, which the page that serves it sends after a
// one-line prefix declaring `__tendbTab`. The prefix is written by 10db's own server, but it is read like
// input: a malformed one leaves the page without a picker rather than with a half-configured one.

import { startPicker } from './picker';
import type { TabConfig } from './tab-channel';

declare const __tendbTab: unknown;

const SEND_LABEL_MAX = 40;
// `PAGE_PICK_BATCH_MAX` in `@10db/contracts`, written here because its values would bundle zod.
const LIMIT_MAX = 20;

/** The prefix's config, or null when any field is off. */
function readConfig(raw: unknown): TabConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { v, mode, sendLabel, limit, path } = raw as Record<string, unknown>; // checked field by field below
  if (v !== 1) return null;
  if (mode !== 'device' && mode !== 'guest') return null;
  if (typeof sendLabel !== 'string' || sendLabel === '' || sendLabel.length > SEND_LABEL_MAX)
    return null;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX)
    return null;
  // One `/` leads: `//host` and `/\host` would leave the page's origin.
  if (typeof path !== 'string' || !/^\/(?![/\\])/.test(path)) return null;
  return { mode, sendLabel, limit, path };
}

const tab = readConfig(typeof __tendbTab === 'undefined' ? null : __tendbTab);

const start = () => {
  if (tab !== null) startPicker({ repoPath: '', tab });
};
if (document.readyState === 'loading')
  document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
