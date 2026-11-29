import { DurableObject } from 'cloudflare:workers';

/** One install's links, sessions and notes; it holds nothing yet. */
export class Install extends DurableObject {}

export default {
  fetch(): Response {
    return new Response('This link has ended.\n', {
      status: 410,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  },
} satisfies ExportedHandler;
