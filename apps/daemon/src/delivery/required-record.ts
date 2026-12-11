import type { RequiredCheckJobDto, RequiredChecksDto } from '@10db/contracts';
import type { RequiredChecks } from '../github';

/** What a batch stores of its pull request's required checks. */
export function requiredOf(read: RequiredChecks): RequiredChecksDto {
  const dto = (job: RequiredChecks['failing'][number]): RequiredCheckJobDto => ({
    name: job.name,
    link: job.link,
    jobId: job.jobId,
    runId: job.runId,
    description: job.description,
  });
  return {
    state: read.state,
    failing: read.failing.map(dto),
    pending: read.pending.map(dto),
    cancelled: read.cancelled.map(dto),
  };
}

/** The same with the head the read was of: a landing credits the checks only on the head that merged. */
export function storedRequired(read: RequiredChecks, head: string | null): RequiredChecksDto {
  return { ...requiredOf(read), ...(head === null ? {} : { head }) };
}
