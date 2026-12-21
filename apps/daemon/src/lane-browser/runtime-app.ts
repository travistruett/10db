import type { AppUrl } from '@10db/contracts';
import { laneUrlTarget } from './lane-reach';

/**
 * The app 10db's runtime holds for a QA step's copy, one it started or the one a pass runs: where it listens and
 * the ledger naming its processes.
 */
export interface RuntimeApp {
  readonly port: number;
  readonly ledgerPath: string | null;
  /** Fresh proof that the runtime still holds the exact Compose container publication captured at launch. */
  readonly holdsPublisher?: () => Promise<boolean>;
  /** Compose was explicit or observed, but the launch could not prove one exact publisher. */
  readonly publisherRefused?: true;
}

/**
 * The runtime's app as the lane browser may reach it; null when the runtime keeps no ledger for it or its
 * address is not one the browser accepts, so nothing could prove who listens.
 */
export function runtimeAppFor(app: {
  readonly appUrl: AppUrl;
  readonly ledgerPath: string | null;
  readonly holdsPublisher?: () => Promise<boolean>;
  readonly publisherRefused?: true;
}): RuntimeApp | null {
  const target = laneUrlTarget(app.appUrl);
  if (app.ledgerPath === null && app.holdsPublisher === undefined && app.publisherRefused !== true)
    return null;
  return target.kind === 'port'
    ? {
        port: target.port,
        ledgerPath: app.ledgerPath,
        ...(app.holdsPublisher === undefined ? {} : { holdsPublisher: app.holdsPublisher }),
        ...(app.publisherRefused === true ? { publisherRefused: true } : {}),
      }
    : null;
}
