import { AccountInput, AccountPatch, AccountSecretInput } from '@10db/contracts';
import { AccountUsageQuery } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const ACCOUNTS_ACTIONS = {
  'GET /accounts': {
    name: 'accounts.list',
    says: 'List the accounts that pay for sessions',
    who: Who.Agent,
  },
  'POST /accounts': {
    name: 'accounts.add',
    says: 'Add an account',
    who: Who.Builder,
    because: Because.Secret,
    body: { kind: 'json', schema: AccountInput },
  },
  'PATCH /accounts/:accountId': {
    name: 'accounts.change',
    says: 'Change an account, such as its name',
    did: 'changed an account',
    who: Who.Partly,
    yours: 'the monthly cap, who pays, the expected identity and the harness settings',
    body: { kind: 'json', schema: AccountPatch },
  },
  'POST /accounts/:accountId/archive': {
    name: 'accounts.archive',
    says: 'Archive an account, so nothing runs on it',
    did: 'archived an account',
    who: Who.AskFirst,
  },
  'PUT /accounts/:accountId/secret': {
    name: 'accounts.set-secret',
    says: "Store an account's key",
    who: Who.Builder,
    because: Because.Secret,
    body: { kind: 'json', schema: AccountSecretInput },
  },
  'GET /accounts/:accountId/identity': {
    name: 'accounts.get-identity',
    says: 'See who an account is signed in as',
    who: Who.Agent,
  },
  'POST /accounts/:accountId/test': {
    name: 'accounts.test',
    says: 'Test an account with one tiny question',
    did: 'tested an account with one tiny question',
    who: Who.Agent,
  },
  'GET /accounts/:accountId/usage': {
    name: 'accounts.get-usage',
    says: "Get an account's tokens and cost for a month",
    who: Who.Agent,
    query: AccountUsageQuery,
  },
  'GET /accounts/pauses': {
    name: 'accounts.list-pauses',
    says: 'List the accounts that are paused, and why',
    who: Who.Agent,
  },
  'POST /accounts/:accountId/resume': {
    name: 'accounts.resume',
    says: "Lift an account's pause, such as one at its monthly cap",
    who: Who.Builder,
    because: Because.Limit,
  },
  'GET /accounts/connecting': {
    name: 'accounts.get-connecting',
    says: 'See which account is being signed in now',
    who: Who.Agent,
  },
  'POST /accounts/:accountId/connect': {
    name: 'accounts.sign-in',
    says: "Start an account's sign-in in the browser",
    who: Who.Builder,
    because: Because.Secret,
  },
  'DELETE /accounts/:accountId/connect': {
    name: 'accounts.cancel-sign-in',
    says: "Give up an account's sign-in under way",
    who: Who.Builder,
    because: Because.Secret,
  },
} as const satisfies Actions;
