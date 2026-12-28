import { Answerer } from '@10db/contracts';
import { fromBuilder, type Principal } from './principal';

/**
 * Who a call acts as, decided by its credential. The builder only when it says so in `ANSWERER_HEADER` and comes
 * with the window's token or a paired device's; the 10db-task skill's own token, and every other credential, is
 * an agent's whatever headers it sends.
 */
export function answererOfRequest(header: string | undefined, principal: Principal): Answerer {
  return header === Answerer.Builder && fromBuilder(principal) ? Answerer.Builder : Answerer.Agent;
}

/** Whether a call is the builder's own: their window's or a paired device's, saying it is the builder. */
export function isBuilderCall(header: string | undefined, principal: Principal): boolean {
  return answererOfRequest(header, principal) === Answerer.Builder;
}
