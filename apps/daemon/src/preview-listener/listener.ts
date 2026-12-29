import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { getRequestListener } from '@hono/node-server';
import type { ProjectId } from '@10db/contracts';
import { repeating, type Clock } from '../clock';
import type { SocketRegistry } from '../devices';
import { SERVER_OPTIONS, Listener } from '../listeners';
import type { Logger } from '../log';
import { proxyHttp, proxyUpgrade, refuseUpgrade } from '../preview-proxy';
import type { ShareListenResult } from '../sharing';
import { admit, type AdmitDeps } from './admit';
import { closesWithItsConnections } from './close-server';
import { createExchange, type ExchangeDeps } from './exchange';
import { noApp, refusal, starting, wantsPage, type OwnAnswer } from './pages';
import { ownerOf, type PreviewSession } from './sessions';

export interface PreviewListenerInput extends AdmitDeps, ExchangeDeps {
  readonly port: number;
  readonly clock: Clock;
  readonly log: Logger;
  readonly sockets: SocketRegistry;
  readonly holderOf: (port: number) => Promise<string | null>;
  /** Where the project's app answers, a loopback address; null for a project that shows none or is gone. */
  readonly appUrlOf: (projectId: ProjectId) => string | null;
  /** The session is being looked at: its project's app is kept running. Answers why it last wasn't, or null. */
  readonly keepUp: (session: PreviewSession) => string | null;
}

/** A page with something open is being looked at: this often it renews its session and its project's app. */
const LOOK_EVERY_MS = 60_000;

function send(res: ServerResponse, { status, headers, body }: OwnAnswer): void {
  res.writeHead(status, headers).end(body);
}

/** Passes one admitted request on to the project's app. */
function toApp(
  input: PreviewListenerInput,
  session: PreviewSession,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  const appUrl = input.appUrlOf(session.projectId);
  if (appUrl === null) {
    send(res, noApp());
    return;
  }
  const why = input.keepUp(session);
  // An answer can stay open for hours (a stream of events), so it ends with the session too.
  res.once(
    'close',
    input.sessions.socketsOf(session).add(ownerOf(session), {
      close: () => {
        res.destroy();
      },
    }),
  );
  proxyHttp(req, res, {
    appUrl,
    ...(req.method === 'GET' && wantsPage(req.headers.accept) ? { noAnswer: starting(why) } : {}),
  });
}

/** Joins one admitted WebSocket to the project's app. */
function toAppSocket(
  input: PreviewListenerInput,
  session: PreviewSession,
  req: IncomingMessage,
  client: Duplex,
  head: Buffer,
): void {
  const appUrl = input.appUrlOf(session.projectId);
  if (appUrl === null) {
    refuseUpgrade(client, '404 Not Found');
    return;
  }
  input.keepUp(session);
  const sockets = input.sessions.socketsOf(session);
  proxyUpgrade(req, client, head, { appUrl, owner: ownerOf(session), sockets });
}

/**
 * An HTTP server on 127.0.0.1 that shows projects' apps, which Tailscale serve fronts on the pages port. It mounts no
 * route of the API: the only paths that are 10db's are the two of the exchange, and every other request is the
 * project's app, passed on once a session holds. `admit` judges the raw request before anything reads it, so there is
 * one reading of its path and headers. Closing it ends every session, so a stopped share leaves no cookie still good.
 */
export async function startPreviewListener(
  input: PreviewListenerInput,
): Promise<ShareListenResult> {
  const exchange = getRequestListener(createExchange(input).fetch);
  const failed = (error: unknown): void => {
    input.log.warn({ error: String(error) }, 'preview: a request failed');
  };
  // Nothing may be thrown out of either handler: Node has no caller to hand it to, and the daemon would stop.
  const server = createServer(SERVER_OPTIONS, (req, res) => {
    try {
      const admitted = admit(input, req, 'page');
      if (admitted.to === 'exchange') exchange(req, res).catch(failed);
      else if (admitted.to === 'app') toApp(input, admitted.session, req, res);
      else send(res, refusal(req.headers.accept, admitted.status, admitted.error));
    } catch (error) {
      failed(error);
      if (res.headersSent) res.destroy();
      else send(res, refusal(undefined, 500, 'internal_error'));
    }
  });
  const close = closesWithItsConnections(server);
  server.on('upgrade', (req: IncomingMessage, client: Duplex, head: Buffer) => {
    client.on('error', () => {
      client.destroy();
    });
    try {
      const admitted = admit(input, req, 'socket');
      if (admitted.to === 'app') toAppSocket(input, admitted.session, req, client, head);
      else if (admitted.to === 'nowhere')
        refuseUpgrade(client, `${String(admitted.status)} ${admitted.error}`);
      else refuseUpgrade(client, '404 not_found');
    } catch (error) {
      failed(error);
      client.destroy();
    }
  });
  const failure = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
    server.once('listening', () => {
      server.off('error', resolve);
      server.on('error', failed);
      resolve(null);
    });
    server.once('error', resolve);
    server.listen(input.port, '127.0.0.1');
  });
  if (failure !== null) {
    if (failure.code === 'EADDRINUSE') {
      return { ok: false, holder: await input.holderOf(input.port) };
    }
    throw failure;
  }
  const looks = repeating(input.clock, LOOK_EVERY_MS, () => {
    for (const session of input.sessions.inUse()) input.keepUp(session);
  });
  looks.start();
  // A server listening on a TCP port reports an AddressInfo.
  const port = (server.address() as AddressInfo).port;
  return {
    ok: true,
    listener: {
      port,
      async close() {
        looks.stop();
        input.sockets.closeListener(Listener.Preview);
        await close();
      },
    },
  };
}
