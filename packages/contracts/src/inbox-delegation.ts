import { z } from 'zod';
import { ProjectId } from './ids';

/**
 * The card kinds the builder may let a coordinating agent answer for them. Each is otherwise the builder's alone:
 * - `acceptance`: Accept takes a criterion as met without proof, Drop takes it off the task.
 * - `try_it`: Accept closes the check the builder was asked to try, untried.
 * - `read_permission`: a plain Read, Grep, Glob or LS card; Allow for project opens the folder to every later
 *   session of the project. A judged card or one for the checkout's secret is never delegated.
 */
export const DelegableCard = {
  Acceptance: 'acceptance',
  TryIt: 'try_it',
  ReadPermission: 'read_permission',
} as const;
export type DelegableCard = (typeof DelegableCard)[keyof typeof DelegableCard];

/** How long a delegation the builder turns on lasts, in hours; null is until they turn it off. */
export const DELEGATION_HOURS = [1, 4, 12] as const;
export const DelegationHours = z.literal(DELEGATION_HOURS);
export type DelegationHours = z.infer<typeof DelegationHours>;

/** The builder's standing delegation, as stored. `until` null lasts until they turn it off. */
export const InboxDelegation = z.object({
  kinds: z.array(z.enum(DelegableCard)).min(1),
  /** The one project it covers; null covers every project. */
  projectId: ProjectId.nullable(),
  until: z.iso.datetime().nullable(),
  since: z.iso.datetime(),
});
export type InboxDelegation = z.infer<typeof InboxDelegation>;

/** `PUT /settings/inbox-delegation`: turn delegation on with its kinds, scope and length, or off with null. */
export const InboxDelegationInput = z.strictObject({
  delegation: z
    .strictObject({
      kinds: z.array(z.enum(DelegableCard)).min(1),
      projectId: ProjectId.nullable(),
      hours: DelegationHours.nullable(),
    })
    .nullable(),
});
export type InboxDelegationInput = z.infer<typeof InboxDelegationInput>;

/** `GET /settings/inbox-delegation`: the delegation in force now, or null when none is. */
export const InboxDelegationDto = z.object({ delegation: InboxDelegation.nullable() });
export type InboxDelegationDto = z.infer<typeof InboxDelegationDto>;
