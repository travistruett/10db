import { readReviewFragment } from '@10db/contracts';
import { notesPanel } from './notes-panel';
import { previewFrame } from './preview-frame';
import { enter, state, ticket, type Answer, type ShellView } from './shell-calls';
import { element } from './shell-markup';

// The review shell: sign in with the link's secret (and its password), then the app in a sandboxed frame
// beside the notes panel. It asks for state every 30 s while visible, offers a new version's reload, and
// shows the asleep screen when the router says the Mac doesn't answer. No framework, no inline script, no
// `style=`, and nothing in `localStorage`.

const POLL_MS = 30_000;
const RELOAD = 'Reload this page to get the new version.';
const OFFLINE = "Couldn't reach the review router. Trying again in 30 s.";
const TURNED_DOWN = "The review router didn't answer as expected. Trying again in 30 s.";
// The sign-in screen's: the fragment is cleared, so only the link itself can sign in again.
const GATE_RELOAD = 'This preview has been updated. Open the link you were sent again.';
const GATE_UNREACHABLE = "Couldn't reach the review router. Open the link you were sent again.";
const GATE_REFUSED = "Couldn't open this preview. Open the link you were sent again.";

// The secret is taken from the fragment, and the fragment cleared, before any request.
const secret = readReviewFragment(location.hash);
history.replaceState(null, '', location.pathname);

const appOrigin =
  document.querySelector('meta[name="tendb-app-origin"]')?.getAttribute('content') ?? '';
const gate = element('gate', HTMLElement);
const gateText = element('gate-text', HTMLParagraphElement);
const form = element('password-form', HTMLFormElement);
const passwordBox = element('password', HTMLInputElement);
const openButton = element('open', HTMLButtonElement);
const review = element('review', HTMLDivElement);
const versionPill = element('version', HTMLSpanElement);
const reloadButton = element('reload', HTMLButtonElement);
const notice = element('notice', HTMLParagraphElement);

const panel = notesPanel(standing);
const frame = previewFrame(appOrigin, {
  picker: (message) => {
    panel.fromFrame(message);
  },
  refused: (id) => {
    panel.refusePick(id);
  },
  loaded: () => {
    panel.frameLoaded();
  },
});
panel.link(frame);
/** The generation in the frame, and the newest the router has named. */
let shown = 0;
let latest = 0;
let ended = false;
let outdated = false;
let waitTimer = 0;
let entering = false;

function showGate(text: string, password = false): void {
  gate.hidden = false;
  review.hidden = true;
  gateText.textContent = text;
  form.hidden = !password;
}

function end(text: string): void {
  ended = true;
  frame.close();
  showGate(text);
}

function say(text: string): void {
  notice.textContent = outdated ? RELOAD : text;
  notice.hidden = notice.textContent === '';
}

/** The answers that change the whole page, wherever they come from. */
function standing(answer: Answer<unknown>): void {
  switch (answer.kind) {
    case 'ended':
      end('This link has ended.');
      break;
    case 'signed_out':
      end('Open the link you were sent.');
      break;
    case 'reload':
      outdated = true;
      if (review.hidden) showGate(GATE_RELOAD);
      else say(RELOAD);
      break;
    case 'failed':
    case 'over_limit':
      if (review.hidden) showGate(GATE_UNREACHABLE);
      else say(OFFLINE);
      break;
    case 'too_large':
    case 'refused':
      if (review.hidden) showGate(GATE_REFUSED);
      else say(TURNED_DOWN);
      break;
    case 'ok':
    case 'password_required':
    case 'wrong_password':
      break;
  }
}

function renderVersion(): void {
  const newer = latest > shown;
  versionPill.textContent = `Version ${String(shown)}`;
  versionPill.hidden = newer;
  reloadButton.hidden = !newer;
}

function apply(view: ShellView): void {
  if (view.ended) {
    end('This link has ended.');
    return;
  }
  latest = view.generation;
  panel.show(view);
  frame.setBuilder(view.builder);
  say('');
  renderVersion();
}

function begin(view: ShellView, first: string): void {
  gate.hidden = true;
  review.hidden = false;
  shown = view.generation;
  apply(view);
  frame.open(first);
}

/**
 * A new ticket for the frame: a new version's reload, or a retry while the Mac is asleep. The ticket opens
 * the link's live generation and doesn't name it, so the state read just before it is the pill's: at
 * worst one older than the frame, which offers a reload that changes nothing rather than hiding one.
 */
async function reopen(): Promise<void> {
  const now = await state();
  if (now.kind !== 'ok') {
    standing(now);
    return;
  }
  apply(now.value);
  if (ended) return;
  const answer = await ticket();
  if (answer.kind !== 'ok') {
    standing(answer);
    return;
  }
  shown = now.value.generation;
  renderVersion();
  frame.open(answer.value);
}

async function refresh(): Promise<void> {
  const answer = await state();
  if (answer.kind === 'ok') apply(answer.value);
  else standing(answer);
}

function waitToRetry(seconds: number): void {
  window.clearInterval(waitTimer);
  let left = seconds;
  openButton.disabled = true;
  const tell = () => {
    gateText.textContent = `That password isn't right. Try again in ${String(left)} s.`;
  };
  tell();
  waitTimer = window.setInterval(() => {
    left -= 1;
    if (left > 0) {
      tell();
      return;
    }
    window.clearInterval(waitTimer);
    openButton.disabled = false;
    gateText.textContent = "That password isn't right. Try again.";
  }, 1000);
}

async function signIn(password?: string): Promise<void> {
  if (entering) return;
  entering = true;
  openButton.disabled = true;
  const answer = await enter(secret, password);
  entering = false;
  openButton.disabled = false;
  switch (answer.kind) {
    case 'ok':
      begin(answer.value.view, answer.value.ticket);
      break;
    case 'password_required':
      showGate('Enter the password to open this preview.', true);
      passwordBox.focus();
      break;
    case 'wrong_password':
      showGate('', true);
      passwordBox.value = '';
      waitToRetry(answer.retryAfter);
      break;
    case 'ended':
    case 'signed_out':
    case 'over_limit':
    case 'too_large':
    case 'refused':
    case 'reload':
    case 'failed':
      standing(answer);
      break;
  }
}

/** A reload of the page: the fragment is gone, so only the session cookie can sign in. */
async function resume(): Promise<void> {
  const answer = await state();
  if (answer.kind !== 'ok') {
    standing(answer);
    return;
  }
  const first = await ticket();
  if (first.kind === 'ok') begin(answer.value, first.value);
  else standing(first);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const password = passwordBox.value;
  if (password !== '') void signIn(password);
});
reloadButton.addEventListener('click', () => void reopen());

window.setInterval(() => {
  if (ended || review.hidden) return;
  if (document.visibilityState === 'visible') void refresh();
  if (frame.asleep) void reopen();
}, POLL_MS);
document.addEventListener('visibilitychange', () => {
  if (!ended && !review.hidden && document.visibilityState === 'visible') void refresh();
});

if (secret === '') void resume();
else void signIn();
