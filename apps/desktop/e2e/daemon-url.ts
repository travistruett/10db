import { E2E_WORKERS, WORKER_INDEX } from './paths';
import { e2eWorkerPorts } from './ports';

const ports = (await e2eWorkerPorts(process.env, E2E_WORKERS))[WORKER_INDEX];
if (ports === undefined) throw new Error(`No ports for worker ${String(WORKER_INDEX)}`);

/** This worker's daemon origin; the runner and its workers read the same ports. */
export const daemonUrl = `http://127.0.0.1:${String(ports.daemon)}`;
