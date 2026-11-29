import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';

// What `cloudflared` does with an ingress rule of `unix:<path>`: the request, as HTTP/1.1, over that
// Unix socket, its answer streamed back.

export async function forwardToSocket(socketPath: string, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    headers[name] = value;
  });
  headers['host'] = url.host;
  return new Promise<Response>((resolve, reject) => {
    const outgoing = httpRequest(
      { socketPath, method: request.method, path: `${url.pathname}${url.search}`, headers },
      (incoming) => {
        const answerHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          for (const one of Array.isArray(value) ? value : [value]) answerHeaders.append(name, one);
        }
        const status = incoming.statusCode ?? 502;
        const empty = status === 204 || status === 304 || request.method === 'HEAD';
        if (empty) incoming.resume();
        resolve(
          new Response(empty ? null : Readable.toWeb(incoming), { status, headers: answerHeaders }),
        );
      },
    );
    outgoing.on('error', reject);
    if (request.body === null) {
      outgoing.end();
    } else {
      Readable.fromWeb(request.body).pipe(outgoing);
    }
  });
}
