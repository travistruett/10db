const HEAD_OPEN = /<head(?=[\s>/])[^>]*>/i;
const BODY_OPEN = /<body(?=[\s>/])/i;
const CSP_NONCE = /'nonce-([A-Za-z0-9+/_=-]+)'/;
const TAG_NONCE = /<script\b[^>]*?\snonce=["']?([A-Za-z0-9+/_=-]+)["']?/i;

/**
 * The nonce a page's scripts carry, so the picker's tag runs under the page's own script policy: the one in its
 * Content-Security-Policy header, else the first on a script tag in the markup. `undefined` when it has none.
 */
export function pageNonce(
  contentSecurityPolicy: string | undefined,
  html: string,
): string | undefined {
  const fromPolicy =
    contentSecurityPolicy === undefined ? undefined : CSP_NONCE.exec(contentSecurityPolicy)?.[1];
  return fromPolicy ?? TAG_NONCE.exec(html)?.[1];
}

/** The picker's script tag; `src` and the nonce are escaped, so neither can end the attribute. */
export function pickerScriptTag(src: string, nonce: string | undefined): string {
  const nonceAttribute = nonce === undefined ? '' : ` nonce="${escapeAttribute(nonce)}"`;
  return `<script src="${escapeAttribute(src)}"${nonceAttribute}></script>`;
}

/**
 * The page with the tag as the first child of `<head>`, ahead of the app's own scripts. A page with no head
 * element before its body is returned as it is: the picker is not forced into markup that has nowhere for it.
 */
export function injectIntoHead(html: string, tag: string): string {
  const head = HEAD_OPEN.exec(html);
  if (head === null) return html;
  const body = BODY_OPEN.exec(html);
  if (body !== null && body.index < head.index) return html;
  const end = head.index + head[0].length;
  return `${html.slice(0, end)}${tag}${html.slice(end)}`;
}

function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
