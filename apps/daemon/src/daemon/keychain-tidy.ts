import { accountSecretRef, getAppSetting, listAccounts, setAppSetting } from '@10db/db';
import { z } from 'zod';
import {
  KeychainError,
  planKeychainTidy,
  serviceHasOneOwner,
  type Keychain,
  type KeychainItem,
} from '../environment';
import type { StateStore } from '../events';
import { CardTier, postNotice } from '../inbox';
import { readSlackWorkspaces } from '../stakeholders';

/** The leftover items already reported, so each is named in Activity once. */
const REPORTED_SETTING = 'keychain.leftoversReported';
const Reported = z.array(z.string());

/**
 * The start's pass over the Keychain items of a service this daemon alone owns: each item gets the label that
 * says what it is, and an item of an account or a workspace that is gone is reported once in Activity, never
 * deleted. A daemon on a shared service (every dev run) lists nothing. It never throws; a failure is logged.
 */
export async function tidyKeychain(deps: {
  readonly state: StateStore;
  readonly keychain: Keychain;
  /** Slack is on: its workspaces were read, so their items can be judged. */
  readonly slack: boolean;
  readonly log: { warn(fields: object, message: string): void };
}): Promise<void> {
  const { state, keychain, log } = deps;
  if (!serviceHasOneOwner(keychain.service)) return;
  let items: readonly KeychainItem[];
  try {
    items = await keychain.items();
  } catch (error) {
    log.warn({ error: errorName(error) }, 'the Keychain items could not be listed');
    return;
  }
  // Read after the only await, so a rename, an archive or a sign-in made meanwhile is seen.
  const plan = planKeychainTidy(items, {
    accounts: listAccounts(state.db, { includeArchived: true }).map((a) => ({
      item: accountSecretRef(a.id),
      kind: a.kind,
      name: a.label,
      archived: a.archived,
    })),
    workspaces: deps.slack ? readSlackWorkspaces(state.db) : null,
  });
  // Each relabel reads and writes back synchronously, so nothing on the event loop can write between them.
  for (const { account, label } of plan.relabel) {
    try {
      const secret = keychain.read(account);
      if (secret === null) continue;
      keychain.write(account, secret, label);
    } catch (error) {
      if (error instanceof KeychainError && error.timedOut) {
        log.warn(
          { account, error: errorName(error) },
          'the Keychain stopped answering; relabelling stopped',
        );
        break;
      }
      log.warn({ account, error: errorName(error) }, 'a Keychain item could not be relabelled');
    }
  }
  reportLeftovers(state, plan.leftovers);
}

function reportLeftovers(
  state: StateStore,
  leftovers: readonly { readonly account: string; readonly label: string }[],
): void {
  state.write((ctx) => {
    const stored = Reported.safeParse(getAppSetting(ctx.tx, REPORTED_SETTING));
    const reported = new Set(stored.success ? stored.data : []);
    const fresh = leftovers.filter((item) => !reported.has(item.account));
    // Only items still left over stay listed, so one the builder deleted drops off.
    const still = leftovers.map((item) => item.account);
    if (fresh.length === 0) {
      if (still.length !== reported.size) setAppSetting(ctx, REPORTED_SETTING, still);
      return;
    }
    const one = fresh.length === 1;
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: null,
      taskId: null,
      key: `keychain-leftovers:${ctx.now}`,
      tone: 'warning',
      line: one
        ? 'A Keychain item 10db made belongs to nothing any more'
        : `${String(fresh.length)} Keychain items 10db made belong to nothing any more`,
      body: [
        'Each was for an account or a Slack workspace that was removed. 10db left them in the Keychain:',
        ...fresh.map((item) => `- ${item.account} (shown as "${item.label}")`),
        'They are labelled so you can find them in Keychain Access, and you can delete them there.',
      ].join('\n'),
    });
    setAppSetting(ctx, REPORTED_SETTING, still);
  });
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'Error');
