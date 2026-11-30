import { describe, expect, it } from 'vitest';
import {
  Framework,
  PackageManager,
  inferServeCommand,
  webPackageOf,
  type WebPackage,
} from './serve-command';

const pkg = (
  scripts: Record<string, string>,
  dir = 'apps/web',
  manager: PackageManager = PackageManager.Pnpm,
): WebPackage => ({ dir, scripts, manager });

// Value: protects=the port-taking form of each framework's dev command; fails_when=a framework's
// flags or the package chosen change; why_new=pure rule table; no_claim=the framework honours the flags
describe('inferServeCommand', () => {
  const cases: readonly {
    name: string;
    web: WebPackage;
    preview?: string;
    command: string;
    framework: Framework;
    namesPort: boolean;
  }[] = [
    {
      name: 'vite with its own port pinned (10db apps/desktop)',
      web: pkg({ 'dev:preview': 'vite --no-cors', dev: 'vite' }, 'apps/desktop'),
      preview: 'pnpm dev:preview',
      command:
        'pnpm --dir apps/desktop exec vite --no-cors --port $PORT --strictPort --host 127.0.0.1',
      framework: Framework.Vite,
      namesPort: true,
    },
    {
      name: 'vite drops its own port, host and strictPort',
      web: pkg({ dev: 'vite dev --port=3000 --host 0.0.0.0 --strictPort --open' }),
      command:
        'pnpm --dir apps/web exec vite dev --open --port $PORT --strictPort --host 127.0.0.1',
      framework: Framework.Vite,
      namesPort: true,
    },
    {
      name: 'next (orgtools)',
      web: pkg({ dev: 'next dev' }, 'orgtools/frontend'),
      command: 'pnpm --dir orgtools/frontend exec next dev -p $PORT -H 127.0.0.1',
      framework: Framework.Next,
      namesPort: true,
    },
    {
      name: 'next (Ampsio)',
      web: pkg({ dev: 'next dev' }, 'amps/frontend'),
      command: 'pnpm --dir amps/frontend exec next dev -p $PORT -H 127.0.0.1',
      framework: Framework.Next,
      namesPort: true,
    },
    {
      name: 'next drops its own -p and -H',
      web: pkg({ dev: 'next dev -p 4000 -H 0.0.0.0 --turbopack' }, 'web'),
      command: 'pnpm --dir web exec next dev --turbopack -p $PORT -H 127.0.0.1',
      framework: Framework.Next,
      namesPort: true,
    },
    {
      name: 'astro under npm',
      web: pkg({ dev: 'astro dev' }, 'site', PackageManager.Npm),
      command: 'cd site && npm exec -- astro dev --port $PORT --host 127.0.0.1',
      framework: Framework.Astro,
      namesPort: true,
    },
    {
      name: 'nuxi under yarn',
      web: pkg({ dev: 'nuxi dev' }, 'web', PackageManager.Yarn),
      command: 'yarn --cwd web exec nuxi dev --port $PORT --host 127.0.0.1',
      framework: Framework.Nuxt,
      namesPort: true,
    },
    {
      name: 'webpack serve at the root',
      web: pkg({ start: 'webpack serve --mode development' }, ''),
      command: 'pnpm exec webpack serve --mode development --port $PORT --host 127.0.0.1',
      framework: Framework.Webpack,
      namesPort: true,
    },
    {
      name: 'react-scripts carries the port in PORT and binds loopback by HOST',
      web: pkg({ start: 'react-scripts start' }),
      command: 'HOST=127.0.0.1 pnpm --dir apps/web exec react-scripts start',
      framework: Framework.ReactScripts,
      namesPort: false,
    },
    {
      name: 'another command is run as it is',
      web: pkg({ dev: 'node server.js --watch' }),
      command: 'pnpm --dir apps/web exec node server.js --watch',
      framework: Framework.Other,
      namesPort: false,
    },
    {
      name: 'bun runs a binary in the package folder',
      web: pkg({ dev: 'vite' }, 'web', PackageManager.Bun),
      command: 'bun run --cwd web vite --port $PORT --strictPort --host 127.0.0.1',
      framework: Framework.Vite,
      namesPort: true,
    },
    {
      name: 'react-scripts at the root under npm, with a trailing newline',
      web: pkg({ start: 'react-scripts start\n' }, '', PackageManager.Npm),
      command: 'HOST=127.0.0.1 npm exec -- react-scripts start',
      framework: Framework.ReactScripts,
      namesPort: false,
    },
    {
      name: 'a chained script under npm runs by name',
      web: pkg({ dev: 'a && b' }, 'web', PackageManager.Npm),
      command: 'npm --prefix web run dev',
      framework: Framework.Other,
      namesPort: false,
    },
    {
      name: 'an unclosed quote is chained',
      web: pkg({ dev: 'vite --base "/x' }, 'web', PackageManager.Bun),
      command: 'bun run --cwd web dev',
      framework: Framework.Other,
      namesPort: false,
    },
    {
      name: 'a preview command with --dir=X names its script',
      web: pkg({ dev: 'next dev', 'dev:x': 'vite' }),
      preview: 'pnpm --dir=apps/web dev:x',
      command: 'pnpm --dir apps/web exec vite --port $PORT --strictPort --host 127.0.0.1',
      framework: Framework.Vite,
      namesPort: true,
    },
    {
      name: 'a chained script runs by name',
      web: pkg({ dev: 'concurrently "vite" "tsc -w"' }),
      command: 'pnpm --dir apps/web run dev',
      framework: Framework.Other,
      namesPort: false,
    },
    {
      name: 'a && script runs by name, and a preview command names its script',
      web: pkg({ dev: 'next dev', 'dev:all': 'pnpm build && next dev' }),
      preview: 'pnpm --dir apps/web run dev:all',
      command: 'pnpm --dir apps/web run dev:all',
      framework: Framework.Other,
      namesPort: false,
    },
  ];
  it.each(cases)('$name', ({ web, preview, command, framework, namesPort }) => {
    expect(inferServeCommand(web, preview ?? null)).toEqual({ command, framework, namesPort });
  });

  it('is null for a package with nothing to serve with', () => {
    expect(inferServeCommand(pkg({ build: 'vite build' }), null)).toBeNull();
  });
});

describe('webPackageOf', () => {
  const root = pkg({ dev: 'vite' }, '');
  const web = pkg({ dev: 'next dev' }, 'apps/web');
  const docs = pkg({ start: 'astro dev' }, 'apps/docs');
  const lib = pkg({ build: 'tsc' }, 'packages/lib');
  const all = [root, web, docs, lib];

  it('picks the nearest serving package of the page files, the most files winning', () => {
    expect(webPackageOf(all, ['apps/web/a.tsx', 'apps/web/b.tsx', 'apps/docs/c.mdx'])).toBe(web);
    expect(webPackageOf(all, ['apps/docs/c.mdx'])).toBe(docs);
    expect(webPackageOf(all, ['packages/lib/x.ts'])).toBe(root);
  });

  it('with no page files takes the root, else the only serving package', () => {
    expect(webPackageOf(all, [])).toBe(root);
    expect(webPackageOf([web, lib], [])).toBe(web);
    expect(webPackageOf([web, docs], [])).toBeNull();
  });

  it('counts the preview command script as a serving script', () => {
    const preview = pkg({ 'dev:preview': 'vite' }, 'apps/desktop');
    expect(webPackageOf([preview], ['apps/desktop/src/App.tsx'])).toBeNull();
    expect(webPackageOf([preview], ['apps/desktop/src/App.tsx'], 'pnpm dev:preview')).toBe(preview);
  });
});
