import { ScreenImageInput, ScreenRefusalInput } from '@10db/contracts';
import { ScreenClaimAsk } from '../request-schemas';
import { type Actions, Because, Who } from './action';

export const WINDOW_ACTIONS = {
  'GET /app': {
    name: 'window.get-app',
    says: 'Serve the app to a paired device',
    who: Who.Window,
  },
  'GET /app/*': {
    name: 'window.get-app-file',
    says: "Serve one of the app's files to a paired device",
    who: Who.Window,
  },
  'GET /dev-ui/connection': {
    name: 'window.get-dev-ui-token',
    says: 'Get the token of the dev window',
    who: Who.Builder,
    because: Because.Secret,
  },
  'POST /events/ticket': {
    name: 'window.get-stream-ticket',
    says: 'Get a ticket that opens the event stream once',
    who: Who.Window,
  },
  'GET /events/stream': {
    name: 'window.open-stream',
    says: "Follow 10db's events as they happen",
    who: Who.Window,
  },
  'POST /screens/claim': {
    name: 'window.claim-screen',
    says: 'Ask for a screen to draw',
    who: Who.Window,
    body: { kind: 'json', schema: ScreenClaimAsk },
  },
  'POST /screens/:requestId/image': {
    name: 'window.send-screen',
    says: 'Hand in a drawn screen',
    who: Who.Window,
    body: { kind: 'json', schema: ScreenImageInput },
  },
  'POST /screens/:requestId/refuse': {
    name: 'window.refuse-screen',
    says: "Say that a screen can't be drawn",
    who: Who.Window,
    body: { kind: 'json', schema: ScreenRefusalInput },
  },
} as const satisfies Actions;
