const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** An identity as a person reads it: a ChatGPT login's "email · workspace id" without the id. */
export function shownIdentity(identity: string): string {
  return identity
    .split(' · ')
    .filter((part) => !UUID.test(part.trim()))
    .join(' · ');
}
