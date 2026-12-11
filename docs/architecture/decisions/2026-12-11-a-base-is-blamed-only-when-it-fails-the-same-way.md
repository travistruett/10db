# A base is blamed for a pull request's failing check only when it fails the same way

- **Date:** 2026-12-11
- **Amends:** `2026-11-24-a-red-base-is-one-fix-not-a-fix-per-pull-request.md`,
  `2026-12-07-a-base-branch-is-red-only-when-a-check-failed-there.md`

## Decision

- A pull request's failing required check whose last finished result on the base is a failure is compared with
  it job by job (`delivery/base-failure-match.ts`), not only by name.
- The jobs compared are the check's own job and those that failed in the pull request's run of it and are no
  failing required check themselves. The notices name the jobs behind the check, or the check's own job when
  none failed behind it.
- The base fails the check another way when one of those jobs did not fail in the base's run, or when both
  jobs' logs say what is wrong (`ciFailureCause`) and say different things. The check is then the pull
  request's own: it is rerun and fixed as any other, and 10db does not merge the base into the pull request
  for it, even for a head that was already waiting on it.
- What cannot be told keeps the match by name: a check that is no Actions job on either side, a run or a log
  GitHub refuses or has not finished writing, and a log with no line that says what is wrong.
- The base's last finished failure is compared while a newer run of it is still going. A check only
  cancelled or still running there, with no finished failure, is waited for as before.
- The waiting notice and the notice of the base merge name the jobs matched on the base, and the waiting
  notice quotes what each job's log there says is wrong.

## Why

A required check that only sums up other jobs fails whichever of them did. A pull request failed it for its
own stale schema while its base failed it for two test shards: 10db waited on the base, merged it in once it
passed, and the pull request stayed red on the same failure, with no fix started.

Detecting such checks by their names was turned down: any job can sum up others. So was matching job names
alone, since one job fails for many causes.

Reading only GitHub, this behaves the same on every account kind.

The costs: a job that is not required and fails beside a plain required check in the same run counts as behind
it, so when it fails only on the pull request, that pull request gets a fix rather than a wait. A pull request failing the base's job and one of its
own gets a fix, and that session may still be shown the base's failing log. Logs that name the same fault in
words that differ between runs read as different causes, which costs a fix session rather than a wait.
