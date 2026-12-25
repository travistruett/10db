import { PermissionChoice, type InboxOption, type LimitName } from '@10db/contracts';
import type { LimitAt } from '../trust';

/** Where a limit card's detail names the limit 10db's judge stopped the call at. */
export const LIMIT_DETAIL = 'limit';
/** Where a limit card's detail holds the call as a grant quotes it (`grantCallSummary`). */
export const GRANT_CALL_DETAIL = 'grantCall';
/** Set on a limit card whose call is too long to keep as a grant: Always in this project needs a note. */
export const NOTE_NEEDED_DETAIL = 'noteNeeded';
/**
 * Set on a card for a sandboxed command, or an edit in the session's own copy, that no judge, limit or hazard is
 * behind. Only such a card's Allow once can be handed to an agent, so a call the broker doesn't mark stays the
 * builder's.
 */
export const PLAIN_CALL_DETAIL = 'plainCall';

const ALWAYS =
  'Calls like this never ask again in this project. Your note can say what to allow, such as "deploys to staging"; with none, only this exact call is allowed.';
const ALWAYS_NEEDS_NOTE =
  "Calls like this never ask again in this project. Say in your note what to allow: this call can't be kept as it is.";

/** The trust line's three answers to a limit or an escalation: once, always in this project, or deny. */
export function limitOptions(noteNeeded: boolean): InboxOption[] {
  return [
    {
      label: PermissionChoice.AllowOnce,
      description: 'Runs this one call. It asks again next time.',
    },
    {
      label: PermissionChoice.AlwaysInProject,
      description: noteNeeded ? ALWAYS_NEEDS_NOTE : ALWAYS,
    },
    { label: PermissionChoice.Deny, description: 'Tells the agent no. Your note goes with it.' },
  ];
}

const TITLES: Readonly<Record<LimitName, string>> = {
  destroys_data: "Let the agent destroy data it didn't create?",
  sends_data_out: 'Let the agent send data out of this Mac?',
  reads_secrets: 'Let the agent read secrets?',
  writes_live: 'Let the agent change a live system?',
};

/** A limit card's title: the limit the call may cross, or that 10db's judge wasn't sure. */
export function limitCardTitle(at: LimitAt): string {
  return at.limit === null ? "Let the agent run a call 10db wasn't sure about?" : TITLES[at.limit];
}
