import { createServer, type Server } from 'node:net';
import { z } from 'zod';

const Port = z.coerce.number().int().min(1).max(65535);

export interface E2ePorts {
  readonly daemon: number;
  readonly ui: number;
}

function listenOnFreePort(): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

class PortError extends Error {
  override readonly name = 'PortError';
}

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === 'string') throw new PortError('Not a TCP server');
  return address.port;
}

/** Ports the OS reports free; all are held until all are known, so they differ. */
export async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(Array.from({ length: count }, listenOnFreePort));
  const ports = servers.map(portOf);
  await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
  return ports;
}

/** The first worker's variables keep the plain names; the others carry their index. */
function variableNames(index: number): { daemon: string; ui: string } {
  const suffix = index === 0 ? '' : `_${String(index)}`;
  return { daemon: `E2E_DAEMON_PORT${suffix}`, ui: `E2E_UI_PORT${suffix}` };
}

/**
 * The daemon and UI ports of every worker of one E2E run, so parallel gates in separate worktrees, and
 * the workers of one run, don't share ports. A port another process takes between this probe and the
 * server's bind fails the run at startup.
 * `E2E_DAEMON_PORT` and `E2E_UI_PORT` (with `_1`, `_2` ... for later workers) fix them for debugging;
 * otherwise free ports are chosen. Either way they are written back to `env`: Playwright's workers load
 * the config again and inherit the runner's environment, so they read the same ports instead of choosing
 * new ones.
 */
export async function e2eWorkerPorts(env: NodeJS.ProcessEnv, count: number): Promise<E2ePorts[]> {
  // `VAR=` means unset, as it does for the daemon's own environment.
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
  const indexes = Array.from({ length: count }, (_, index) => index);
  const fixed = indexes.map((index) => {
    const names = variableNames(index);
    return z
      .object({ [names.daemon]: Port.optional(), [names.ui]: Port.optional() })
      .transform((parsed) => ({ daemon: parsed[names.daemon], ui: parsed[names.ui] }))
      .parse(present);
  });
  const missing = fixed.reduce(
    (sum, one) => sum + Number(one.daemon === undefined) + Number(one.ui === undefined),
    0,
  );
  const chosen = missing === 0 ? [] : await freePorts(missing);
  const next = (): number => {
    const port = chosen.shift();
    if (port === undefined) throw new PortError('No free port was chosen');
    return port;
  };
  return fixed.map((one, index) => {
    const ports = { daemon: one.daemon ?? next(), ui: one.ui ?? next() };
    const names = variableNames(index);
    env[names.daemon] = String(ports.daemon);
    env[names.ui] = String(ports.ui);
    return ports;
  });
}
