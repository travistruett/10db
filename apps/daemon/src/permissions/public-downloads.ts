/**
 * A public download place and its hosts. A family the project's files don't call for is not offered,
 * so a Rust project is never shown npm's registry because one request to it was refused.
 */
export interface PublicDownloadFamily {
  readonly name: string;
  readonly hosts: string[];
  /** The file names, any one of which makes the family relevant, or null when it always is. */
  readonly needsFile: string | null;
}

/**
 * `needsFile` names a predicate the caller checks with `baseFiles`: a file name, or several
 * alternatives joined by `|` (`Dockerfile|compose.yml`). A name starting with `*` is a suffix.
 */
const DOCKER_FILES =
  'Dockerfile|*.Dockerfile|docker-compose.yml|docker-compose.yaml|compose.yml|compose.yaml';

/**
 * The public places a build downloads its dependencies from. Each host serves read-only, public
 * downloads. Hosts that take uploads, or serve anything a user posts, are never listed: `upload.pypi.org`,
 * `crates.io`, `github.com`, `raw.githubusercontent.com`, `gist.githubusercontent.com`,
 * `objects.githubusercontent.com` and storage buckets.
 */
export const PUBLIC_DOWNLOAD_FAMILIES: readonly PublicDownloadFamily[] = [
  {
    name: 'Docker Hub',
    hosts: [
      'auth.docker.io',
      'registry-1.docker.io',
      'production.cloudflare.docker.com',
      'production.cloudfront.docker.com',
    ],
    needsFile: DOCKER_FILES,
  },
  {
    name: 'GitHub Container Registry',
    hosts: ['ghcr.io', 'pkg-containers.githubusercontent.com'],
    needsFile: DOCKER_FILES,
  },
  { name: 'Quay', hosts: ['quay.io', 'cdn.quay.io'], needsFile: DOCKER_FILES },
  { name: 'npm', hosts: ['registry.npmjs.org'], needsFile: 'package.json' },
  { name: 'Yarn', hosts: ['registry.yarnpkg.com', 'repo.yarnpkg.com'], needsFile: 'package.json' },
  {
    name: 'PyPI downloads',
    hosts: ['pypi.org', 'files.pythonhosted.org'],
    needsFile: 'pyproject.toml|requirements.txt|setup.py|Pipfile|poetry.lock|uv.lock',
  },
  { name: 'crates', hosts: ['index.crates.io', 'static.crates.io'], needsFile: 'Cargo.toml' },
  { name: 'Go modules', hosts: ['proxy.golang.org', 'sum.golang.org'], needsFile: 'go.mod' },
  { name: 'RubyGems', hosts: ['rubygems.org', 'index.rubygems.org'], needsFile: 'Gemfile' },
  { name: 'Debian', hosts: ['deb.debian.org', 'security.debian.org'], needsFile: null },
  {
    name: 'Ubuntu',
    hosts: ['archive.ubuntu.com', 'security.ubuntu.com', 'ports.ubuntu.com'],
    needsFile: null,
  },
  { name: 'Alpine', hosts: ['dl-cdn.alpinelinux.org'], needsFile: null },
  { name: 'NodeSource', hosts: ['deb.nodesource.com', 'rpm.nodesource.com'], needsFile: null },
  { name: 'Google Fonts', hosts: ['fonts.googleapis.com', 'fonts.gstatic.com'], needsFile: null },
];

/** True when `baseFiles` holds a file the predicate `needsFile` names. */
function met(needsFile: string | null, baseFiles: (name: string) => boolean): boolean {
  if (needsFile === null) return true;
  return needsFile.split('|').some((alternative) => baseFiles(alternative));
}

/**
 * The families that have a member among the `refused` hosts and whose files the project holds
 * (`baseFiles` answers for a file name or a `*suffix` pattern). A family with no `needsFile` is
 * always offered once one of its hosts is refused.
 */
export function familiesFor(
  refused: string[],
  baseFiles: (name: string) => boolean,
): PublicDownloadFamily[] {
  const blocked = new Set(refused.map((host) => host.toLowerCase()));
  return PUBLIC_DOWNLOAD_FAMILIES.filter(
    (family) => family.hosts.some((host) => blocked.has(host)) && met(family.needsFile, baseFiles),
  );
}
