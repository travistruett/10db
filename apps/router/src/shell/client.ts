// A placeholder shell: it signs in with the link's secret (and a password when asked) and frames the app.
// The review shell's screens replace it.

const appOrigin =
  document.querySelector('meta[name="tendb-app-origin"]')?.getAttribute('content') ?? '';
const status = document.querySelector('#status');
const form = document.querySelector<HTMLFormElement>('#password');
const frame = document.querySelector<HTMLIFrameElement>('#app');
const secret = new URLSearchParams(location.hash.slice(1)).get('s') ?? '';
history.replaceState(null, '', location.pathname);

function show(text: string): void {
  if (status !== null) status.textContent = text;
}

async function enter(password?: string): Promise<void> {
  const response = await fetch('/__10db/enter', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ v: 1, secret, ...(password === undefined ? {} : { password }) }),
  });
  if (response.status === 401) {
    if (form !== null) form.hidden = false;
    show('Enter the password.');
    return;
  }
  if (!response.ok) {
    show('This link has ended.');
    return;
  }
  const answer: unknown = await response.json();
  const ticket =
    typeof answer === 'object' && answer !== null && 'ticket' in answer
      ? String(answer.ticket)
      : '';
  if (form !== null) form.hidden = true;
  show('');
  if (frame !== null) {
    frame.src = `${appOrigin}/__10db/open?t=${encodeURIComponent(ticket)}`;
    frame.hidden = false;
  }
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = new FormData(form).get('password');
  void enter(typeof value === 'string' ? value : undefined);
});

void enter();
