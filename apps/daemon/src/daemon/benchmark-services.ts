import {
  ConflictError,
  type BenchmarkStatusDto,
  type OpenRouterSyncStatusDto,
} from '@10db/contracts';
import type { ApiServices } from '../api';
import type { BenchmarkSync } from '../benchmarks';
import { AA_KEY_ACCOUNT, KeychainError, KeychainLabel, type Keychain } from '../environment';

/** The benchmark side of the HTTP API: the sync's status and the Artificial Analysis key. */
export type BenchmarkApiServices = Pick<
  ApiServices,
  'benchmarkStatus' | 'syncBenchmarks' | 'setBenchmarkKey' | 'removeBenchmarkKey'
>;

/** A Keychain that refuses is a conflict the builder can act on, not a server fault. */
async function keychainConflict<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof KeychainError) throw new ConflictError(error.message);
    throw error;
  }
}

export function createBenchmarkServices(deps: {
  readonly benchmarks: Pick<BenchmarkSync, 'status' | 'sync'>;
  readonly keychain: Keychain;
  /** Started with `TENDB_BENCHMARKS=off`: the key is not read or written, even to say whether it is set. */
  readonly off: boolean;
  /** OpenRouter's sync status; with no sync running it says whether a kill switch is why. */
  readonly openRouter: () => OpenRouterSyncStatusDto;
}): BenchmarkApiServices {
  /**
   * The sync records whether a key was there when it last ran; the card shows whether one is there now, so
   * a key set a second ago reads as set. The read is off the event loop: Settings asks on every visit.
   */
  const withLiveKey = async (status: BenchmarkStatusDto): Promise<BenchmarkStatusDto> => ({
    ...status,
    keyConfigured: deps.off
      ? false
      : await keychainConflict(
          async () => (await deps.keychain.readAsync(AA_KEY_ACCOUNT)) !== null,
        ),
    off: deps.off,
    openRouter: deps.openRouter(),
  });
  const refuseWhenOff = (): void => {
    if (deps.off) throw new ConflictError('Started with TENDB_BENCHMARKS=off');
  };
  /** A sync already running read the key before the change, so one after it checks the new state. */
  const syncAfterKeyChange = (): void => {
    const running = deps.benchmarks.status().syncing;
    const started = deps.benchmarks.sync();
    if (running) void started.then(() => deps.benchmarks.sync());
  };
  return {
    benchmarkStatus: () => withLiveKey(deps.benchmarks.status()),
    async syncBenchmarks() {
      return withLiveKey(await deps.benchmarks.sync());
    },
    async setBenchmarkKey(input) {
      refuseWhenOff();
      await keychainConflict(() => {
        deps.keychain.write(AA_KEY_ACCOUNT, input.key, KeychainLabel.ArtificialAnalysisKey);
      });
      // The sync checks the key with AA and never rejects; the status says it is running and the card follows it.
      // A sync already running read the key before this one, so the new key is checked by a sync after it.
      syncAfterKeyChange();
      return withLiveKey(deps.benchmarks.status());
    },
    async removeBenchmarkKey() {
      refuseWhenOff();
      await keychainConflict(() => {
        deps.keychain.remove(AA_KEY_ACCOUNT);
      });
      // With no key a sync records that and asks no one, which clears an earlier refusal from the status.
      syncAfterKeyChange();
      return withLiveKey(deps.benchmarks.status());
    },
  };
}
