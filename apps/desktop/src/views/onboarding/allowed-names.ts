import { RunHostReason, type RunHost } from '@10db/contracts';

/** The hosts a run allowed for itself, as family names when it has them ("Docker Hub, npm"), else the hosts. */
export function allowedNames(hosts: readonly RunHost[]): string {
  return [...new Set(hosts.map((host) => host.family ?? host.host))].join(', ');
}

/** The hosts the judge cleared for a run, apart from the public download families. */
export function judgedHosts(hosts: readonly RunHost[]): readonly RunHost[] {
  return hosts.filter((host) => host.reason === RunHostReason.Judge);
}

/** The run's public download families, without the hosts the judge cleared. */
export function downloadFamilies(hosts: readonly RunHost[]): readonly RunHost[] {
  return hosts.filter((host) => host.reason !== RunHostReason.Judge);
}
