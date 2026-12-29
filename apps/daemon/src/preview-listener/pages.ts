/** The headers of a page of 10db's own on this listener: it runs nothing and is never kept. */
export const OWN_PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
} as const;

const escaped = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** One plain page: a title, a line under it, and how often it asks again. */
function page(title: string, line: string, reloadSeconds: number | null): string {
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    (reloadSeconds === null
      ? ''
      : `<meta http-equiv="refresh" content="${String(reloadSeconds)}">`) +
    `<title>${escaped(title)}</title>` +
    '<style>body{font:16px/1.5 system-ui;max-width:32rem;margin:20vh auto 0;padding:0 1rem;' +
    'color-scheme:light dark}h1{font-size:1.25rem}</style>' +
    `<h1>${escaped(title)}</h1><p>${escaped(line)}</p>`
  );
}

/** Nothing answers at the app's address yet; `why` is what stopped the last try to start it. */
export const startingPage = (why: string | null): string =>
  why === null
    ? page('Starting the preview…', 'This page opens by itself once the app answers.', 2)
    : page('The app isn’t running', why, 10);

export const openAgainPage = (): string =>
  page('Open this page from 10db again', 'This preview has ended, or its link was used.', null);

export const noAppPage = (): string =>
  page('This project shows no app', 'Set its app address in 10db, then open it again.', null);
