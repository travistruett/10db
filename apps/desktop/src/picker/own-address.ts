// An app often has its own address built into its pages (`http://localhost:3000`), which on a reviewer's computer is
// that computer. The door names every address the app may call itself by, and what the page asks of one is asked of
// the page's own origin instead. The app's files are left as they are: Next counts the length of the text it sends.

/** `url` on the page's own origin when it names one of `own`; else null. */
function atHome(url: unknown, own: ReadonlySet<string>): string | null {
  if (typeof url !== 'string' && !(url instanceof URL)) return null;
  let at: URL;
  try {
    at = new URL(url, location.href);
  } catch {
    return null;
  }
  return own.has(at.origin) ? `${location.origin}${at.pathname}${at.search}${at.hash}` : null;
}

/** Corrects a link or form as it is used, before the browser follows it. */
function correct(target: EventTarget | null, own: ReadonlySet<string>): void {
  if (!(target instanceof Element)) return;
  const link = target.closest('a[href], area[href]');
  const home = link === null ? null : atHome(link.getAttribute('href'), own);
  if (home !== null) link?.setAttribute('href', home);
}

/** Sends to the page's own origin what the page asks of an address in `origins`, the app's own on the builder's Mac. */
export function callHome(origins: readonly string[]): void {
  const own: ReadonlySet<string> = new Set(origins);
  if (own.size === 0) return;

  /** A constructor or function whose first argument is an address. */
  const first = (args: unknown[]): unknown[] => {
    const home = atHome(args[0], own);
    return home === null ? args : [home, ...args.slice(1)];
  };
  // A handler is typed by `object` alone; what stands behind each is the browser's own function or constructor.
  const asked: ProxyHandler<object> = {
    construct: (target, args: unknown[], made): object =>
      Reflect.construct(
        target as new (...args: unknown[]) => object,
        first(args),
        made as new (...args: unknown[]) => object,
      ),
    apply: (target, self, args: unknown[]): unknown =>
      Reflect.apply(target as (...args: unknown[]) => unknown, self, first(args)),
  };
  // A proxy stands for the very thing behind it.
  const turned = <T extends object>(given: T): T => new Proxy<object>(given, asked) as T;
  window.fetch = turned(window.fetch);
  window.Request = turned(window.Request);
  window.EventSource = turned(window.EventSource);
  window.open = turned(window.open);
  navigator.sendBeacon = turned(navigator.sendBeacon.bind(navigator));
  const request = XMLHttpRequest.prototype;
  // eslint-disable-next-line typescript/unbound-method -- called back with the request it was called on
  request.open = new Proxy(request.open, {
    apply(target, self, args: unknown[]): unknown {
      const [method, ...rest] = args;
      return Reflect.apply(target as (...args: unknown[]) => unknown, self, [
        method,
        ...first(rest),
      ]);
    },
  });

  for (const kind of ['click', 'auxclick'])
    document.addEventListener(
      kind,
      (event) => {
        correct(event.target, own);
      },
      true,
    );
  document.addEventListener(
    'submit',
    (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const home = atHome(form.getAttribute('action'), own);
      if (home !== null) form.setAttribute('action', home);
    },
    true,
  );
  // A picture or script already asked for fails first; it is asked for again where the reviewer can reach it.
  document.addEventListener(
    'error',
    (event) => {
      const from = event.target;
      if (!(from instanceof HTMLImageElement || from instanceof HTMLMediaElement)) return;
      const home = atHome(from.getAttribute('src'), own);
      if (home !== null) from.src = home;
    },
    true,
  );
}
