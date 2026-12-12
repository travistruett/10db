import { describe, expect, it } from 'vitest';
import { checkConcreteHost } from './network-hosts';
import { familiesFor, PUBLIC_DOWNLOAD_FAMILIES } from './public-downloads';

const NEVER_LISTED = new Set([
  'upload.pypi.org',
  'crates.io',
  'github.com',
  'raw.githubusercontent.com',
  'gist.githubusercontent.com',
  'objects.githubusercontent.com',
]);
const PUSH_CAPABLE = [
  'Docker Hub',
  'GitHub Container Registry',
  'Quay',
  'npm',
  'Yarn',
  'RubyGems',
  'crates',
];

describe('public download families', () => {
  it('lists only concrete read-only hosts, and gates every push-capable family on a project file', () => {
    for (const family of PUBLIC_DOWNLOAD_FAMILIES) {
      for (const host of family.hosts) {
        expect(checkConcreteHost(host)).toBe(host);
        expect(NEVER_LISTED.has(host)).toBe(false);
        expect(host.includes('bucket') || host.includes('s3.')).toBe(false);
      }
    }
    for (const name of PUSH_CAPABLE) {
      expect(PUBLIC_DOWNLOAD_FAMILIES.find((f) => f.name === name)?.needsFile).not.toBeNull();
    }
  });

  it('offers a family only for a refused member whose project file exists', () => {
    const dockerfile = (name: string): boolean => name === 'Dockerfile';
    expect(familiesFor(['auth.docker.io'], dockerfile).map((f) => f.name)).toEqual(['Docker Hub']);
    expect(familiesFor(['auth.docker.io'], () => false)).toEqual([]);
    expect(familiesFor(['deb.debian.org'], () => false).map((f) => f.name)).toEqual(['Debian']);
    expect(familiesFor(['evil.example.com', 'crates.io'], () => true)).toEqual([]);
  });
});
