import { BatchStartInput, ListReachQuery, RetryInput, WorkstreamListQuery } from '@10db/contracts';
import { SkipsRunQuery, WorkstreamChangesQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const RUNS_ACTIONS = {
  'GET /workstreams': {
    name: 'runs.list',
    says: 'List runs, the active ones unless you ask for more',
    who: Who.Agent,
    query: WorkstreamListQuery,
  },
  'GET /workstreams/:id': {
    name: 'runs.get',
    says: 'Get one run with its steps',
    who: Who.Agent,
  },
  'POST /workstreams/:id/cancel': {
    name: 'runs.cancel',
    says: 'Cancel a run',
    did: 'cancelled a run',
    who: Who.Agent,
  },
  'POST /workstreams/:id/retry': {
    name: 'runs.retry',
    says: 'Run a failed run again, with a note if it helps',
    did: 'ran a failed run again',
    who: Who.Agent,
    body: { kind: 'json', schema: RetryInput },
  },
  'GET /workstreams/:id/changes': {
    name: 'runs.get-changes',
    says: 'Get the diff, commits and file counts of a run',
    who: Who.Agent,
    query: WorkstreamChangesQuery,
  },
  'GET /workstreams/:id/watchpoint-hits': {
    name: 'runs.get-watchpoint-hits',
    says: 'See which watched files a run changed, and the notes on each',
    who: Who.Agent,
  },
  'GET /workstreams/:id/skips': {
    name: 'runs.list-skips',
    says: 'List the calls a run skipped because they crossed a limit',
    who: Who.Agent,
  },
  'POST /workstreams/:id/skips/run': {
    name: 'runs.run-skipped',
    says: 'Run the calls a run skipped because they crossed a limit',
    who: Who.Builder,
    because: Because.Limit,
    query: SkipsRunQuery,
  },
  'GET /projects/:projectId/batches': {
    name: 'runs.list-batches',
    says: "List a project's batches, which are tasks that land together",
    who: Who.Agent,
    query: ListReachQuery,
  },
  'POST /projects/:projectId/batches': {
    name: 'runs.start-batch',
    says: 'Start several tasks together',
    did: 'started several tasks together',
    who: Who.Agent,
    body: { kind: 'json', schema: BatchStartInput },
  },
  'POST /batches/:batchId/ship': {
    name: 'runs.ship-batch',
    says: 'Ship a batch now, or try a failed one again',
    did: 'had a batch ship',
    who: Who.Partly,
    yours: 'landing a batch with no pull request where the project holds its work for you to merge',
  },
  'POST /batches/:batchId/abandon': {
    name: 'runs.abandon-batch',
    says: 'Abandon a batch without landing it',
    did: 'abandoned a batch without landing it',
    who: Who.Agent,
  },
} as const satisfies Actions;
