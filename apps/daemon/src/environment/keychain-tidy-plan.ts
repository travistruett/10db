import type { AccountKind } from '@10db/contracts';
import {
  AA_KEY_ACCOUNT,
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  slackBotAccount,
  VAPID_ACCOUNT,
  type KeychainItem,
} from './keychain';
import { accountItemLabel, KeychainLabel, leftoverLabel, slackBotLabel } from './keychain-labels';

/** An account row as the tidy pass sees it: the Keychain account its secret would be under, and its name. */
interface TidyAccount {
  readonly item: string;
  readonly kind: AccountKind;
  readonly name: string;
  readonly archived: boolean;
}

interface TidyWorkspace {
  readonly teamId: string;
  readonly teamName: string;
}

interface LabelledItem {
  readonly account: string;
  readonly label: string;
}

interface KeychainTidyPlan {
  /** Items whose label differs from what it should be, leftovers included. */
  readonly relabel: readonly LabelledItem[];
  /** Items 10db wrote for an account or a workspace this install no longer has. */
  readonly leftovers: readonly LabelledItem[];
}

/** What `accountSecretRef` and `slackBotAccount` put before an id. */
const ACCOUNT_ITEM_PREFIX = 'account:';
const SLACK_BOT_ITEM = /^slack-bot:.+$/;

/**
 * What a start's tidy pass does to the items of a service this daemon alone owns. An item 10db does not name
 * (the OpenRouter key and the legacy Slack item, which start removes, or anything else) is left alone. With
 * `workspaces` null (Slack off) the Slack items are left alone too, since no workspace was read.
 */
export function planKeychainTidy(
  items: readonly KeychainItem[],
  names: {
    readonly accounts: readonly TidyAccount[];
    readonly workspaces: readonly TidyWorkspace[] | null;
  },
): KeychainTidyPlan {
  const fixed = new Map<string, string>([
    [AA_KEY_ACCOUNT, KeychainLabel.ArtificialAnalysisKey],
    [REVIEW_CONTROL_TOKEN_ACCOUNT, KeychainLabel.ReviewControlToken],
    [REVIEW_TUNNEL_TOKEN_ACCOUNT, KeychainLabel.ReviewTunnelToken],
    [REVIEW_DOOR_KEY_ACCOUNT, KeychainLabel.ReviewDoorKey],
    [VAPID_ACCOUNT, KeychainLabel.PushKey],
  ]);
  const accounts = new Map(names.accounts.map((a) => [a.item, a]));
  const workspaces =
    names.workspaces === null
      ? null
      : new Map(names.workspaces.map((w) => [slackBotAccount(w.teamId), w.teamName]));

  /** The label an item should have and whether it is a leftover; null leaves it alone. */
  function wanted(account: string): { label: string; leftover: boolean } | null {
    const label = fixed.get(account);
    if (label !== undefined) return { label, leftover: false };
    if (account.startsWith(ACCOUNT_ITEM_PREFIX)) {
      const row = accounts.get(account);
      return row === undefined || row.archived
        ? { label: leftoverLabel(account), leftover: true }
        : { label: accountItemLabel(row.kind, row.name), leftover: false };
    }
    if (workspaces !== null && SLACK_BOT_ITEM.test(account)) {
      const teamName = workspaces.get(account);
      return teamName === undefined
        ? { label: leftoverLabel(account), leftover: true }
        : { label: slackBotLabel(teamName), leftover: false };
    }
    return null;
  }

  const relabel: LabelledItem[] = [];
  const leftovers: LabelledItem[] = [];
  for (const item of items) {
    const want = wanted(item.account);
    if (want === null) continue;
    if (item.label !== want.label) relabel.push({ account: item.account, label: want.label });
    if (want.leftover) leftovers.push({ account: item.account, label: want.label });
  }
  return { relabel, leftovers };
}
