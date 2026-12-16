import { useRemoteHost } from '../../../hosts/remote-host';

/**
 * Where an account's key is kept, for the middle of a sentence. The daemon writes it, so a window showing
 * another Mac names that Mac: the key typed here never enters this Mac's Keychain.
 */
export function useLoginKeychain(): string {
  const host = useRemoteHost();
  return host === null ? 'your login Keychain' : `${host.name}'s login Keychain`;
}
