// The shell's fixed elements in `shell.html`, found by id and checked for their kind.

export class ShellMarkupError extends Error {
  override name = 'ShellMarkupError';
}

export function element<T extends HTMLElement>(id: string, kind: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new ShellMarkupError(`shell.html has no ${kind.name} #${id}`);
  return found;
}
