import { isAsleepMessage } from './shell-calls';
import { element } from './shell-markup';

// The app's frame, always loaded through `<app origin>/__10db/open?t=<ticket>`. The router's asleep page
// says so with a `postMessage`; one counts only from the frame's window and the app's origin. While asleep
// the frame is hidden and loaded again on each retry; a load that sends no asleep message within a moment
// shows the app again.

const AWAKE_AFTER_MS = 500;

export interface PreviewFrame {
  open(ticket: string): void;
  readonly asleep: boolean;
  setBuilder(name: string): void;
  close(): void;
}

export function previewFrame(appOrigin: string): PreviewFrame {
  const frame = element('app', HTMLIFrameElement);
  const asleepBox = element('asleep', HTMLDivElement);
  const asleepText = element('asleep-text', HTMLParagraphElement);
  let attempt = 0;
  let asleepAttempt = -1;
  let asleep = false;

  function setAsleep(value: boolean): void {
    asleep = value;
    frame.hidden = value;
    asleepBox.hidden = !value;
  }

  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== appOrigin) return;
    if (!isAsleepMessage(event.data)) return;
    asleepAttempt = attempt;
    setAsleep(true);
  });

  frame.addEventListener('load', () => {
    const loaded = attempt;
    if (!asleep) return;
    window.setTimeout(() => {
      if (asleep && loaded === attempt && asleepAttempt !== loaded) setAsleep(false);
    }, AWAKE_AFTER_MS);
  });

  return {
    open(ticket) {
      attempt += 1;
      frame.src = `${appOrigin}/__10db/open?t=${encodeURIComponent(ticket)}`;
    },
    get asleep() {
      return asleep;
    },
    setBuilder(name) {
      asleepText.textContent = `${name}'s Mac is asleep. The preview is back when it is.`;
    },
    close() {
      frame.remove();
      asleepBox.hidden = true;
    },
  };
}
