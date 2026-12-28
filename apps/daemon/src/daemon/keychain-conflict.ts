import { ConflictError } from '@10db/contracts';
import { KeychainError } from '../environment';

/** A Keychain that refuses is a conflict the builder can act on, not a server fault. */
export async function keychainConflict<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof KeychainError) throw new ConflictError(error.message);
    throw error;
  }
}
