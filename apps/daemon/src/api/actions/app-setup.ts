import {
  OnboardingAllowHostsBody,
  OnboardingCommitBody,
  OnboardingSpeedUpBody,
  OnboardingStartBody,
} from '@10db/contracts';
import { type Actions, Because, Who } from './action';

export const APP_SETUP_ACTIONS = {
  'GET /projects/:projectId/onboarding': {
    name: 'app-setup.get',
    says: "See how working out a project's app is going",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding': {
    name: 'app-setup.start',
    says: "Have 10db work out how to run a project's app, in a copy of its own",
    did: "had 10db work out how to run a project's app",
    who: Who.Agent,
    body: { kind: 'json', schema: OnboardingStartBody },
  },
  'POST /projects/:projectId/onboarding/background': {
    name: 'app-setup.continue-in-background',
    says: "Let the work on a project's app go on in the background",
    did: "let the work on a project's app go on in the background",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding/retry': {
    name: 'app-setup.retry',
    says: "Try again to work out a project's app after it failed",
    did: "had 10db try again to work out a project's app",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding/task': {
    name: 'app-setup.file-task',
    says: "Turn a failed attempt to work out a project's app into a task",
    did: "turned a failed attempt to work out a project's app into a task",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding/commit': {
    name: 'app-setup.commit-file',
    says: "Commit the 10db.json that sets what a project's copies run",
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: OnboardingCommitBody },
  },
  'POST /projects/:projectId/onboarding/allow-hosts': {
    name: 'app-setup.allow-hosts',
    says: 'Allow the network hosts a setup was refused, and set up again',
    who: Who.Builder,
    because: Because.Limit,
    body: { kind: 'json', schema: OnboardingAllowHostsBody },
  },
  'POST /projects/:projectId/onboarding/keep-hosts': {
    name: 'app-setup.keep-hosts',
    says: "Keep the network hosts a setup used as the project's own",
    who: Who.Builder,
    because: Because.Limit,
  },
  'POST /projects/:projectId/onboarding/not-now': {
    name: 'app-setup.dismiss',
    says: "Close the Inbox card about a project's worked-out app for now",
    did: "closed the Inbox card about a project's worked-out app for now",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding/stop': {
    name: 'app-setup.stop',
    says: "Stop working out a project's app and remove its copy",
    did: "stopped working out a project's app and removed its copy",
    who: Who.Agent,
  },
  'POST /projects/:projectId/onboarding/speed-up': {
    name: 'app-setup.stop-another-app',
    says: 'Stop another app so a waiting setup has room to go on',
    did: 'stopped another app so a waiting setup could go on',
    who: Who.Agent,
    body: { kind: 'json', schema: OnboardingSpeedUpBody },
  },
  'POST /projects/:projectId/onboarding/start-anyway': {
    name: 'app-setup.start-anyway',
    says: "Start a waiting setup's app without the memory it waits for",
    did: "started a waiting setup's app without the memory it waited for",
    who: Who.Agent,
  },
  'GET /projects/:projectId/onboarding/picture': {
    name: 'app-setup.get-picture',
    says: "Get the picture of a project's app that a setup took",
    who: Who.Agent,
  },
  'GET /projects/:projectId/onboarding/file': {
    name: 'app-setup.get-file',
    says: 'Get the 10db.json a setup drafted, and what it changes',
    who: Who.Agent,
  },
  'GET /projects/:projectId/onboarding/log': {
    name: 'app-setup.get-log',
    says: "Get the last lines of a setup's log",
    who: Who.Agent,
  },
  'GET /app-status': {
    name: 'app-setup.list-statuses',
    says: "List whether each project's app is worked out and healthy",
    who: Who.Agent,
  },
} as const satisfies Actions;
