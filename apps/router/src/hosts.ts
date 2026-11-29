// Which of the router's hosts a request is for, by name alone. The label's tag is checked after this, and
// only then is a Durable Object touched. The tunnel's own name (`t-<install>`) is `other`: an outside request
// to it gets "This link has ended" and never reaches the Mac.

export type RouterHost =
  | { kind: 'shell'; label: string }
  | { kind: 'app'; label: string }
  | { kind: 'control' }
  | { kind: 'other' };

const LABEL = /^[a-z2-7]{26}$/;

export function classifyHost(hostname: string, domain: string, controlHost: string): RouterHost {
  const name = hostname.toLowerCase();
  if (name === controlHost) return { kind: 'control' };
  const suffix = `.${domain}`;
  if (!name.endsWith(suffix)) return { kind: 'other' };
  const first = name.slice(0, -suffix.length);
  if (LABEL.test(first)) return { kind: 'shell', label: first };
  if (first.startsWith('app-') && LABEL.test(first.slice(4))) {
    return { kind: 'app', label: first.slice(4) };
  }
  return { kind: 'other' };
}
