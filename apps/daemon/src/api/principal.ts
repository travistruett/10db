import { TicketScope } from '@10db/contracts';
import type { DeviceId } from '@10db/contracts';

/** Who a request or stream ticket belongs to once its credential is checked. */
export type Principal =
  | { readonly kind: 'this_mac' }
  | { readonly kind: 'dev_ui' }
  | { readonly kind: 'render' }
  | { readonly kind: 'device'; readonly deviceId: DeviceId }
  /** The 10db-task skill, run by an agent: never the builder. */
  | { readonly kind: 'agent_skill' }
  | { readonly kind: 'none' };

/** The builder's own clients: the 10db window on this Mac, or a paired device. */
export const fromBuilder = (principal: Principal): boolean =>
  principal.kind === 'this_mac' || principal.kind === 'device';

/** The stream-ticket scope a principal may mint; null when it may not mint one. */
export function ticketScopeOf(p: Principal): TicketScope | null {
  switch (p.kind) {
    case 'this_mac':
    case 'device':
      return TicketScope.Full;
    case 'dev_ui':
      return TicketScope.DevUi;
    case 'render':
    case 'agent_skill':
    case 'none':
      return null;
  }
}
