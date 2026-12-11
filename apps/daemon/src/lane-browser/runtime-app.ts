import type { AppUrl } from '@10db/contracts';
import { laneUrlTarget } from './lane-reach';

/**
 * The app 10db's runtime holds for a QA step's copy, one it started or the one a pass runs: where it listens and
 * the ledger naming its processes.
 */
export interface RuntimeApp {
  readonly port: number;
  readonly ledgerPath: string;
}

/**
 * The runtime's app as the lane browser may reach it; null when the runtime keeps no ledger for it or its
 * address is not one the browser accepts, so nothing could prove who listens.
 */
export function runtimeAppFor(app: {
  readonly appUrl: AppUrl;
  readonly ledgerPath: string | null;
}): RuntimeApp | null {
  if (app.ledgerPath === null) return null;
  const target = laneUrlTarget(app.appUrl);
  return target.kind === 'port' ? { port: target.port, ledgerPath: app.ledgerPath } : null;
}
