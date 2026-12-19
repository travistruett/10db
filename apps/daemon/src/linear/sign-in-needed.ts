import { Provider } from '@10db/contracts';
import { ReachEvidence } from './reporter-reach';

const HELD = 'Its Linear updates are held and go out once it is.';

/**
 * Pure: which account needs a Linear sign-in and how to give it one, by the harness that runs it. It is the
 * reason a held update carries, and so the line the project's Inbox card leads with.
 */
export function signInNeeded(label: string, harness: Provider | null): string {
  if (harness === null)
    return `${label} isn't signed in to Linear. Add an API key on the project's Linear page, or sign the account in under Settings › MCP Servers. ${HELD}`;
  switch (harness) {
    case Provider.Codex:
      return `${label} isn't signed in to Linear. Add an API key on the project's Linear page, or sign the account in under Settings › MCP Servers: Connect Linear signs it in in your browser. ${HELD}`;
    case Provider.Claude:
      return `${label} isn't signed in to Linear. Add an API key on the project's Linear page, or sign the account in under Settings › MCP Servers, then finish with /mcp in Claude Code (or connect Linear on claude.ai). ${HELD}`;
  }
}

/** Pure: why an account whose only way to Linear is a connector switched off for the project reaches none. */
export function connectorOffNote(label: string): string {
  return `${label}'s claude.ai Linear connector is off for this project. Turn it on under Settings › MCP Servers.`;
}

/** Pure: the reason an update held for that carries. */
export function connectorOffHeld(label: string): string {
  return `${connectorOffNote(label)} Its Linear updates are held and go out once it is on.`;
}

/**
 * Pure: why a run that ended without calling Linear spent a try instead of being held: the account's Linear works,
 * so a sign-in would not change it.
 */
export function noLinearCall(label: string, evidence: ReachEvidence): string {
  const works = ((): string => {
    switch (evidence) {
      case ReachEvidence.Answered:
        return `${label}'s Linear answered earlier in this conversation`;
      case ReachEvidence.SignedIn:
        return `${label}'s Linear sign-in check says it is signed in`;
      case ReachEvidence.KeyUsable:
        return "this project's Linear key was checked as the session started";
    }
  })();
  return `The session ended without calling Linear, though ${works}, so this isn't a sign-in; it counts as a failed try and is tried again.`;
}

/** Where a project's Linear key is replaced. */
const KEY_PLACE = 'Settings › This Project › Linear';

/**
 * Pure: why a project's saved Linear key can't be used, naming the key and where to replace it. The account's
 * own sign-in never stands in for it, so the line never asks for one. `why` finishes "This project's Linear key".
 */
export function keyUnusable(why: string): string {
  return `This project's Linear key ${why}. Replace it under ${KEY_PLACE}.`;
}

/** Pure: the reason an update held for an unusable key carries. */
export function keyHeld(reason: string): string {
  return `${reason} Its Linear updates are held and go out once the key is replaced.`;
}

/** Pure: a write Linear refused a project's key: Linear's own words, then what a key made without Write needs. */
export function keyWriteRefused(why: string): string {
  return `${why.replace(/[.\s]+$/u, '')}. If this project's Linear key lacks Write, replace it under ${KEY_PLACE}.`;
}
