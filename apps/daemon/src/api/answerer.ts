import { Answerer } from '@10db/contracts';
import { fromBuilder, type Principal } from './principal';

/**
 * Who a call acts as. The builder only when it says so in `ANSWERER_HEADER`, comes from the builder's own app or a
 * paired device, and is not the 10db-task skill's (no `SKILL_VERSION_HEADER`): the skill reads the window's token,
 * so a coordinating agent's call never passes for the builder's. Every other call is an agent's.
 */
export function answererOfRequest(
  header: string | undefined,
  skillHeader: string | undefined,
  principal: Principal,
): Answerer {
  return header === Answerer.Builder && skillHeader === undefined && fromBuilder(principal)
    ? Answerer.Builder
    : Answerer.Agent;
}
