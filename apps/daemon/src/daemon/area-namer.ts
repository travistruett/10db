import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ModelTier, projectHarness, signInHarnessOf } from '@10db/contracts';
import { defaultAccountId, getAccountRow, listAccountModels, type DbReader } from '@10db/db';
import type { Launcher } from '../environment';
import type { AreaNamer } from '../folders';
import { CompletionError, NO_DEFAULT_ACCOUNT, type AgentAdapter } from '../sessions';
import { tierDefaultChoice } from '../team';

/** The tier that names areas: a cheap, quick model, since naming and merging a few dozen candidates needs no more. */
const NAMING_MODEL = ModelTier.Efficient;

export interface AreaNamerDeps {
  readonly adapter: Pick<AgentAdapter, 'complete'>;
  readonly launcher: Pick<Launcher, 'session'>;
  readonly db: DbReader;
  /** Where each question gets its own empty folder to start in. */
  readonly scratchRoot: string;
}

/**
 * Asks a model of the project's own account, at its Efficient tier on whichever harness it runs (the default
 * account only for a folder that is not yet a project), to name and merge area candidates. The question is
 * never moved to another account: the project's account is the builder's billing line. It starts in a new
 * empty folder of 10db's own and carries paths as text: the model gets no tool and no project file,
 * so nothing of the repository is read or run on its behalf.
 */
export function createAreaNamer(deps: AreaNamerDeps): AreaNamer {
  return async (prompt, signal, on) => {
    const id = on?.accountId ?? defaultAccountId(deps.db);
    if (id === null) throw new CompletionError(NO_DEFAULT_ACCOUNT);
    const account = getAccountRow(deps.db, id);
    // A project's own pair; before a project exists, the account's default harness.
    const harness = on === undefined ? signInHarnessOf(account.kind) : projectHarness(on, account);
    // The tier's model on this account, by the tier's default and never by score, so naming is never refused.
    const choice = tierDefaultChoice(deps.db, { accountId: id, harness }, NAMING_MODEL, null, {
      budgetCeiling: null,
    });
    if (choice === null)
      throw new CompletionError(`${account.label} offers no model to name areas with.`);
    const launch = deps.launcher.session(
      account,
      harness,
      choice.model,
      listAccountModels(deps.db, id),
    );
    const cwd = await mkdtemp(join(deps.scratchRoot, 'areas-'));
    try {
      return await deps.adapter.complete({
        cwd,
        prompt,
        model: launch.model,
        env: launch.env,
        account: launch.expect,
        ...(signal === undefined ? {} : { signal }),
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };
}
