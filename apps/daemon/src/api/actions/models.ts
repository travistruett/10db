import {
  BenchmarkKeyInput,
  JudgeCallsPageQuery,
  JudgeConfigPatch,
  JudgeReplayPreviewQuery,
  JudgeReplayRequest,
  ModelMeasuresQuery,
  ModelPicksQuery,
  ModelsQuery,
  PlaybookInput,
} from '@10db/contracts';
import { type Actions, Because, Who } from './action';

export const MODELS_ACTIONS = {
  'GET /models': {
    name: 'models.list',
    says: 'List the models the accounts can reach, with prices',
    who: Who.Agent,
    query: ModelsQuery,
  },
  'GET /models/picks': {
    name: 'models.list-picks',
    says: 'List the model 10db would pick for each role on an account',
    who: Who.Agent,
    query: ModelPicksQuery,
  },
  'GET /models/measures': {
    name: 'models.get-measures',
    says: "Get one model's scores and speeds",
    who: Who.Agent,
    query: ModelMeasuresQuery,
  },
  'GET /models/offers': {
    name: 'models.list-offers',
    says: 'List what each account offers',
    who: Who.Agent,
  },
  'GET /models/status': {
    name: 'models.get-catalogue-status',
    says: 'See where the list of models came from, and when',
    who: Who.Agent,
  },
  'POST /models/refresh': {
    name: 'models.refresh',
    says: 'Fetch the list of models again',
    who: Who.Agent,
    quiet: true,
  },
  'GET /playbook': {
    name: 'models.get-playbook',
    says: 'Get the playbook that says which model does each step, for every project',
    who: Who.Agent,
  },
  'PUT /playbook': {
    name: 'models.set-playbook',
    says: 'Change the playbook that says which model does each step, for every project',
    did: 'changed the playbook that says which model does each step',
    who: Who.Partly,
    yours: 'a change that ends your approval of plans for a rigor that has it',
    body: { kind: 'json', schema: PlaybookInput },
  },
  'GET /projects/:projectId/playbook': {
    name: 'models.get-project-playbook',
    says: 'Get the playbook a project uses',
    who: Who.Agent,
  },
  'PUT /projects/:projectId/playbook': {
    name: 'models.set-project-playbook',
    says: 'Change the playbook a project uses',
    did: 'changed the playbook a project uses',
    who: Who.Partly,
    yours: 'a change that ends your approval of plans for a rigor that has it',
    body: { kind: 'json', schema: PlaybookInput },
  },
  'GET /playbook/move-report': {
    name: 'models.get-playbook-leftovers',
    says: 'List the old model settings the playbook could not take over',
    who: Who.Agent,
  },
  'DELETE /playbook/move-report': {
    name: 'models.dismiss-playbook-leftovers',
    says: 'Dismiss the list of old model settings the playbook could not take over',
    did: 'dismissed the old model settings the playbook could not take over',
    who: Who.Agent,
  },
  'GET /benchmarks/status': {
    name: 'models.get-benchmark-status',
    says: 'See when model benchmarks were last fetched',
    who: Who.Agent,
  },
  'POST /benchmarks/sync': {
    name: 'models.sync-benchmarks',
    says: 'Fetch model benchmarks again',
    who: Who.Agent,
    quiet: true,
  },
  'PUT /benchmarks/key': {
    name: 'models.set-benchmark-key',
    says: 'Store the key that fetches model benchmarks',
    who: Who.Builder,
    because: Because.Secret,
    body: { kind: 'json', schema: BenchmarkKeyInput },
  },
  'DELETE /benchmarks/key': {
    name: 'models.remove-benchmark-key',
    says: 'Remove the key that fetches model benchmarks',
    who: Who.Builder,
    because: Because.Secret,
  },
  'GET /judge': {
    name: 'models.get-judge',
    says: "See which model makes 10db's small decisions, and how sure it must be",
    who: Who.Agent,
  },
  'PATCH /judge': {
    name: 'models.change-judge',
    says: "Change which model makes 10db's small decisions",
    did: "changed which model makes 10db's small decisions",
    who: Who.Partly,
    yours:
      'switching the judge on or off, the account decisions run on, which model decides whether a call crosses a limit, and how sure it must be',
    body: { kind: 'json', schema: JudgeConfigPatch },
  },
  'GET /judge/models': {
    name: 'models.list-judge-models',
    says: "List the models that could make 10db's small decisions",
    who: Who.Agent,
  },
  'GET /judge/calls/page': {
    name: 'models.list-judge-calls',
    says: 'List the small decisions a model made for 10db, a page at a time',
    who: Who.Agent,
    query: JudgeCallsPageQuery,
  },
  'GET /judge/decisions': {
    name: 'models.get-judge-stats',
    says: 'See how each kind of small decision went over the last 30 days',
    who: Who.Agent,
  },
  'GET /judge/replay': {
    name: 'models.get-replay-options',
    says: 'See what asking other models the same decisions again would send',
    who: Who.Agent,
    query: JudgeReplayPreviewQuery,
  },
  'POST /judge/replay': {
    name: 'models.replay-decisions',
    says: 'Send past decisions to other models to compare their answers',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: JudgeReplayRequest },
  },
  'GET /judge/replays': {
    name: 'models.list-replays',
    says: 'List past comparisons of decision models',
    who: Who.Agent,
  },
  'GET /settings/band-trial': {
    name: 'models.get-trial',
    says: 'See how the trial of handoff sizes is going',
    who: Who.Agent,
  },
} as const satisfies Actions;
