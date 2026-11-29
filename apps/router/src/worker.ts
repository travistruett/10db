import { appProxy } from './app-proxy';
import { controlRoutes } from './control-routes';
import { readConfig, type Env } from './env';
import { classifyHost } from './hosts';
import { checkLabel } from './label';
import { endedPage } from './pages';
import { shellRoutes } from './shell-routes';

export { Install } from './install';

// The order of checks is the security: the host by name, then the label's tag (or the control token's),
// and only then a Durable Object. Any host the router doesn't serve, the tunnel's own name included, gets
// "This link has ended" with no object touched and no fetch made.

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const config = readConfig(env);
    if (config === null) {
      return new Response("The router isn't configured.\n", {
        status: 500,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    const host = classifyHost(new URL(request.url).hostname, config.domain, config.controlHost);
    switch (host.kind) {
      case 'control':
        return controlRoutes(request, env, config);
      case 'shell':
      case 'app': {
        const label = await checkLabel(config.labelKey, host.label);
        if (label === null) return endedPage();
        return host.kind === 'shell'
          ? shellRoutes(request, env, ctx, config, label)
          : appProxy(request, env, config, label);
      }
      case 'other':
        return endedPage();
    }
  },
} satisfies ExportedHandler<Env>;
