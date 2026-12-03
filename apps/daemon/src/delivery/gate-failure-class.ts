import { BaseVerdict } from '@10db/contracts';
import { keyTestFile } from './gate-failure-keys';
import { touchedBy } from './gate-failures';

/**
 * Where a failing gate's failure comes from, which decides what is done about it:
 * - `Hold`: every failing key is one the base already had, and nothing the run changed explains one, so a fix
 *   attempt could not help and the run waits for the base.
 * - `FixLoop`: the run's own work may have brought a key, so it takes the fix loop as before.
 */
export const GateFailureClass = { Hold: 'hold', FixLoop: 'fix_loop' } as const;
export type GateFailureClass = (typeof GateFailureClass)[keyof typeof GateFailureClass];

/** What a gate said of one commit on the base line: red with its failure keys, or green. */
export interface BaseLineRecord {
  readonly commit: string;
  readonly verdict: BaseVerdict;
  readonly keys: readonly string[];
}

export interface GateFailureInput {
  /** The failing gate's keys. */
  readonly keys: readonly string[];
  /** The records on the base line, newest first. */
  readonly records: readonly BaseLineRecord[];
  /** The commits a red record holds that no green record on the line holds: where its keys may have come in. */
  readonly mayHaveBrought: (record: BaseLineRecord) => ReadonlySet<string>;
  /** Whether `tip` holds `ancestor` (a commit holds itself). */
  readonly holds: (tip: string, ancestor: string) => boolean;
  /** The commits of the gated tree that are the run's own. */
  readonly ownCommits: ReadonlySet<string>;
  /** The files the run changed, repo-relative. */
  readonly changedFiles: readonly string[];
}

export type GateFailureVerdict =
  | {
      readonly kind: typeof GateFailureClass.Hold;
      readonly keys: readonly string[];
      /** The newest red record a key rests on. */
      readonly record: BaseLineRecord;
    }
  | {
      readonly kind: typeof GateFailureClass.FixLoop;
      /** The keys that did come from the base, which the fix brief names. */
      readonly baseKeys: readonly string[];
    };

/**
 * Sorts a failing gate against the records of its base line. A key came from the base when a red record
 * holds it and (1) no other record at that record's commit, or at a commit that holds it, lacks the key (a
 * green, or a red without it, may mean it was fixed since), and (2) none of the commits that may have brought
 * it is the run's own. The failure is the base's only when it has keys, all of them came from the base, and
 * no key's test file is one the run changed; otherwise it is the run's, and errs toward the fix loop.
 */
export function classifyGateFailure(input: GateFailureInput): GateFailureVerdict {
  const { records } = input;
  const used = new Set<BaseLineRecord>();
  const lacks = (other: BaseLineRecord, key: string): boolean => !other.keys.includes(key);

  const baseKeys = input.keys.filter((key) => {
    const sources = records.filter(
      (record) =>
        record.verdict === BaseVerdict.Red &&
        record.keys.includes(key) &&
        !records.some(
          (other) =>
            other !== record &&
            lacks(other, key) &&
            (other.commit === record.commit || input.holds(other.commit, record.commit)),
        ) &&
        ![...input.mayHaveBrought(record)].some((commit) => input.ownCommits.has(commit)),
    );
    sources.forEach((record) => used.add(record));
    return sources.length > 0;
  });

  const touched = input.keys.some((key) => {
    const file = keyTestFile(key);
    return file !== null && touchedBy(file, input.changedFiles);
  });
  const newest = records.find((record) => used.has(record));
  if (input.keys.length === 0 || baseKeys.length < input.keys.length || touched || !newest)
    return { kind: GateFailureClass.FixLoop, baseKeys };
  return { kind: GateFailureClass.Hold, keys: baseKeys, record: newest };
}
