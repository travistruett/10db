import type { RunHost } from '@10db/contracts';
import { allowedNames, downloadFamilies, judgedHosts } from './allowed-names';

/**
 * The hosts a run allowed for itself, one line for the public download families and a separate one for the
 * hosts the judge cleared, so the builder sees which is which.
 */
export function HostNames({ hosts }: { readonly hosts: readonly RunHost[] }) {
  const downloads = downloadFamilies(hosts);
  const judged = judgedHosts(hosts);
  return (
    <>
      {downloads.length > 0 ? (
        <span style={{ display: 'block' }}>{`Downloads from ${allowedNames(downloads)}`}</span>
      ) : null}
      {judged.length > 0 ? (
        <span style={{ display: 'block' }}>{`Cleared by the judge: ${allowedNames(judged)}`}</span>
      ) : null}
    </>
  );
}
