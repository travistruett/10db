/** A file no page shows: a test, an end-to-end spec, Markdown, or CI configuration. */
const UNSHOWN = [/\.(test|spec)\.[^/]+$/, /(^|\/)e2e\//, /\.md$/, /^\.github\//];

/** Whether a change to `path` can show on no page: it checks the app, explains it or builds it. */
export const isUnshownFile = (path: string): boolean => UNSHOWN.some((p) => p.test(path));
