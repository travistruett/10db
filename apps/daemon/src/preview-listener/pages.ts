/** The headers of a page of 10db's own on this listener: it runs nothing and is never kept. */
const OWN_PAGE_HEADERS = {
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

/** An answer of 10db's own on this listener. */
export interface OwnAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const own = (status: number, body: string): OwnAnswer => ({
  status,
  headers: OWN_PAGE_HEADERS,
  body,
});

/** Whether a browser asked for a page, rather than a script, a picture or data. */
export const wantsPage = (accept: string | undefined): boolean =>
  accept?.includes('text/html') === true;

/** Nothing answers at the app's address yet; `why` is what stopped the last try to start it. */
export const starting = (why: string | null): OwnAnswer =>
  own(
    502,
    why === null
      ? page('Starting the preview…', 'This page opens by itself once the app answers.', 2)
      : page('The app isn’t running', why, 10),
  );

export const noApp = (): OwnAnswer =>
  own(
    404,
    page('This project shows no app', 'Set its app address in 10db, then open it again.', null),
  );

/** A refused request: with no session, a page a person can act on where one was asked for; else a line of JSON. */
export const refusal = (accept: string | undefined, status: number, error: string): OwnAnswer =>
  status === 401 && wantsPage(accept)
    ? own(
        401,
        page(
          'Open this page from 10db again',
          'This preview has ended, or its link was used.',
          null,
        ),
      )
    : {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({ error }),
      };
