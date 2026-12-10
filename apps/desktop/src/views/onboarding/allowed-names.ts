import type { RunHost } from '@10db/contracts';

/** The hosts a run allowed for itself, as family names when it has them ("Docker Hub, npm"), else the hosts. */
export function allowedNames(hosts: readonly RunHost[]): string {
  return [...new Set(hosts.map((host) => host.family ?? host.host))].join(', ');
}
