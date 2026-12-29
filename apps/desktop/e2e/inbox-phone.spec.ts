import { resolve, join } from 'node:path';
import {
  chromium,
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { AccountKind } from '@10db/contracts';
import { z } from 'zod';
import { toolsAreInstalled } from './claude-is-installed';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR, E2E_TOKEN } from './paths';
import { openNewPlan } from './new-plan-session';
import { runSeed } from './run-seed';
import { Tasks } from './session-fixtures';
import { test } from './routed-test';
import { auth, createProject } from './shape-project';
import { fakeTauriShell, type TauriCall } from './tauri-window';
import { startLiveApp } from './live-app';
import { freeLoopbackPort, startTlsStandIn, type TlsStandIn } from './tls-standin';

// Core flow 3: a card is answered from a phone paired through the share listener: a stand-in for
// `tailscale serve` (tls-standin.ts) and a fake Tailscale CLI (fake-tailscale.mjs) stand between the phone's
// Chromium and the daemon. The flow ends with a second window, another Mac's app, that adds this Mac as its
// host. It is one flow in stages: each stage is a test in this serial file, and what a later stage needs (the
// share port, the phone, the window, the devices before it paired) is kept in the variables below. The
// questions are written into a project of this spec's own.

const PROJECT_NAME = 'e2e-inbox-phone';

const OpenCards = z.array(
  z.looseObject({
    id: z.string(),
    projectId: z.string(),
    title: z.string(),
    options: z.array(z.looseObject({ label: z.string() })),
  }),
);

test.describe.configure({ mode: 'serial' });

let projectId = '';

const fqdn = 'mac.e2e.ts.net';
const title = 'Ship the phone Inbox?';
// Left open: the Mac's page shows it once it has loaded, which is when "the answered card is gone" means something.
const stays = 'Hold the phone card for later?';
const hostUrl = `https://${fqdn}:4319`;
const daemonHost = new URL(daemonUrl).host;
const onThisMac = (url: string) => new URL(url).host === daemonHost;
const onHost = (url: string) => new URL(url).host === `${fqdn}:4319`;

/** What the laptop's window needs in every stage after the one that opens it. */
interface LaptopWindow {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly shell: Awaited<ReturnType<typeof fakeTauriShell>>;
  readonly rail: Locator;
  readonly menu: Locator;
}

let sharePort: number | undefined;
let pagesPort: number | undefined;
let standIn: TlsStandIn | undefined;
let browser: Browser | undefined;
let phone: BrowserContext | undefined;
let mobile: Page | undefined;
let laptopStandIn: TlsStandIn | undefined;
let laptopBrowser: Browser | undefined;
let laptopWindow: LaptopWindow | undefined;
let devicesBefore: string[] | undefined;
/** Every request and socket the laptop's window opens, with the load it came from. */
const seen: { readonly url: string; readonly load: number }[] = [];
let loads = 0;

/** What an earlier stage made; a stage that runs without it says which one is missing. */
function made<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`${what} was not made: an earlier stage did not run`);
  return value;
}

/** The accounts the laptop's window signs in and adds on its host, by label. */
const REMOTE_ACCOUNTS = {
  claude: 'Laptop Claude',
  codex: 'Laptop ChatGPT',
  keyed: 'Laptop Key',
} as const;

/** Adds a login account on the host and returns its id. */
async function createAccount(
  request: APIRequestContext,
  kind: AccountKind,
  label: string,
): Promise<string> {
  const added = await request.post(`${daemonUrl}/accounts`, {
    headers: auth,
    data: { kind, label },
  });
  expect(added.ok()).toBe(true);
  return z.object({ account: z.object({ id: z.string() }) }).parse(await added.json()).account.id;
}

const inboxUrl = (search: string) => `/inbox?project=${projectId}${search}`;

const Shared = z.looseObject({ state: z.string() });

/** Writes one open question card into the project, as a lane's `ask_human` would. */
function seedQuestion(questionTitle: string): void {
  runSeed(
    'seed-question-card',
    resolve(E2E_DATA, '10db.sqlite'),
    JSON.stringify({
      projectId,
      title: questionTitle,
      body: 'Seeded for the phone check.',
      options: [
        { label: 'Yes', description: '' },
        { label: 'No', description: '' },
      ],
    }),
  );
}

const DeviceIds = z.array(z.looseObject({ id: z.string() }));

/** The ids of the devices this Mac's daemon lists. */
async function deviceIds(request: APIRequestContext): Promise<string[]> {
  return DeviceIds.parse(
    await (await request.get(`${daemonUrl}/devices`, { headers: auth, maxRetries: 2 })).json(),
  ).map((device) => device.id);
}

/** Shown to the builder with the pull request, not asserted on. */
async function shot(testInfo: TestInfo, name: string): Promise<void> {
  const { page: laptop } = made(laptopWindow, "the laptop's window");
  const path = testInfo.outputPath(`${name}.png`);
  await laptop.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.beforeAll(async ({ request }) => {
  projectId = await createProject(request, PROJECT_NAME);
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await toolsAreInstalled(page);
});

test.afterAll(async () => {
  await laptopBrowser?.close();
  await laptopStandIn?.close();
  await browser?.close();
  await standIn?.close();
});

test("a phone pairs from the bar's Remote access card", async ({ page, request }) => {
  seedQuestion(title);
  seedQuestion(stays);

  // Sharing on, as the Remote Access page does: the name's certificate asked for, then Share.
  sharePort = await freeLoopbackPort();
  pagesPort = await freeLoopbackPort();
  expect((await request.post(`${daemonUrl}/sharing/certificate`, { headers: auth })).ok()).toBe(
    true,
  );
  const shared = await request.put(`${daemonUrl}/sharing`, {
    headers: auth,
    data: { enabled: true, port: sharePort, pagesPort },
  });
  expect(shared.ok()).toBe(true);
  await expect
    .poll(
      async () =>
        Shared.parse(
          await (
            await request.get(`${daemonUrl}/sharing`, { headers: auth, maxRetries: 2 })
          ).json(),
        ).state,
    )
    .toBe('ready');
  standIn = await startTlsStandIn({ fqdn, sharePort, login: 'e2e@example.com' });
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${fqdn} 127.0.0.1`] });

  // Pairing starts from the bar's Remote access card, which says what a paired phone can do.
  await page.goto(inboxUrl(''));
  await page.getByRole('button', { name: 'Remote access: on' }).click();
  const remoteCard = page.getByRole('group', { name: 'Remote access' });
  await expect(remoteCard.getByText(/answer the Inbox/)).toBeVisible();
  await remoteCard.getByRole('button', { name: /^Pair (a|another) phone$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Pair a Device' });
  // The pointer moves onto the dialog, as a person's does to read the code: the card closes, the dialog stays.
  await dialog.hover();
  await expect(remoteCard).toBeHidden();
  const label = await dialog.getByLabel(/^Pairing code /).getAttribute('aria-label');
  const code = (label ?? '').replace(/^Pairing code /, '').replace(' ', '');
  expect(code).toMatch(/^[0-9A-Z]{8}$/);

  phone = await browser.newContext({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    // The test says nothing about the worker, and one would cache the page between steps.
    serviceWorkers: 'block',
  });
  phone.setDefaultTimeout(20_000);
  // The runner traces this context too (`trace: retain-on-failure`), so a failure keeps the phone's trace.
  mobile = await phone.newPage();
  await mobile.goto(`https://${fqdn}:${String(standIn.port)}/app/pair#code=${code}`);
  await expect(mobile.getByRole('heading', { name: /^Paired with/ })).toBeVisible();
  // Notifications come first once paired; with the worker blocked here, the page says why it can't offer them.
  await expect(mobile.getByText(/This browser can’t show notifications here/)).toBeVisible();
  // The dialog on the Mac says who paired, then closes, and the card lists the phone.
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Remote access: on' }).click();
  await expect(remoteCard.getByLabel('Paired devices')).toBeVisible();
  await page.keyboard.press('Escape');
});

test("a card is answered from the phone's Inbox, and the Mac's list drops it", async ({
  page,
  request,
}) => {
  const phoneContext = made(phone, 'the phone');
  const mobilePage = made(mobile, "the phone's page");
  const openCards = OpenCards.parse(
    await (
      await request.get(`${daemonUrl}/inbox?state=OPEN`, { headers: auth, maxRetries: 2 })
    ).json(),
  );
  const answeredId = z.string().parse(openCards.find((card) => card.title === title)?.id);
  const currentId = z.string().parse(openCards.find((card) => card.title === stays)?.id);
  const installNotificationStandIn = ({
    answered,
    current,
  }: {
    answered: string;
    current: string;
  }): void => {
    const closed: string[] = [];
    const notifications = [answered, current].map((id) => ({
      tag: id,
      data: { id },
      close: () => closed.push(id),
    }));
    const getNotifications = () =>
      Promise.resolve(notifications.filter((entry) => !closed.includes(entry.tag)));
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: () => Promise.resolve({ getNotifications }),
        register: () => Promise.resolve({ getNotifications }),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
    Object.defineProperty(window, '__tendbNotificationTest', {
      configurable: true,
      value: { closed },
    });
  };
  const notificationIds = { answered: answeredId, current: currentId };
  await phoneContext.addInitScript(installNotificationStandIn, notificationIds);
  await mobilePage.evaluate(installNotificationStandIn, notificationIds);
  await mobilePage.getByRole('link', { name: 'Open Inbox' }).click();
  // The row in the list sheet, not the card's own title, which may already be drawn under the sheet.
  await mobilePage.getByRole('listbox', { name: 'Inbox' }).getByText(title).click();
  await mobilePage.getByRole('radio', { name: /Yes/ }).click();
  await mobilePage.getByRole('button', { name: /^Send Answer/ }).click();
  await expect(mobilePage.getByText(title)).toHaveCount(0);
  await expect
    .poll(
      async () =>
        z.object({ closed: z.array(z.string()) }).parse(
          JSON.parse(
            await mobilePage.evaluate(() => {
              const value: unknown = Reflect.get(window, '__tendbNotificationTest');
              return JSON.stringify(value);
            }),
          ),
        ).closed,
    )
    .toEqual([answeredId]);
  // An old tap should explain the answer, even with a different question still open.
  const cardUrl = (id: string) => new URL(`/app/inbox/${id}`, mobilePage.url()).href;
  await mobilePage.goto(cardUrl(answeredId));
  await expect(mobilePage.getByText('Already resolved')).toBeVisible();
  await expect(mobilePage.getByText(title).first()).toBeVisible();
  await expect(mobilePage.getByRole('button', { name: /^Send Answer/ })).toHaveCount(0);
  await mobilePage.goto(cardUrl(currentId));
  await expect(mobilePage.getByText(stays).first()).toBeVisible();
  await expect(mobilePage.getByRole('button', { name: /^Send Answer/ })).toBeVisible();
  // The Mac sees the same: once its list has loaded (the card left open is in it), the answered card is not.
  await page.goto(inboxUrl('&kind=question'));
  await expect(page.getByText(stays).first()).toBeVisible();
  await expect(page.getByText(title)).toHaveCount(0);
});

test('the phone chats in a project it picks, plans there and files a task', async ({ request }) => {
  const mobilePage = made(mobile, "the phone's page");
  // The app opens on the sessions, and the places under them are out of the way once one is open.
  await mobilePage.goto(new URL('/app/', mobilePage.url()).href);
  await expect(mobilePage).toHaveURL(/\/app\/sessions$/);
  const places = mobilePage.getByRole('navigation', { name: 'Places' });
  const newSession = mobilePage.getByRole('button', { name: 'New Session', exact: true });
  const send = mobilePage.getByRole('button', { name: 'Send', exact: true });
  const message = mobilePage.getByRole('textbox', { name: 'Message' });
  const pickProject = async () => {
    await mobilePage.getByRole('combobox', { name: 'Project', exact: true }).click();
    await mobilePage.getByRole('option', { name: PROJECT_NAME }).click();
  };
  await newSession.click();
  await expect(places).toBeHidden();
  await pickProject();
  await message.fill('Name three fonts');
  await send.click();
  await expect(mobilePage.getByText('Inter, Söhne and Geist.')).toBeVisible();

  // The phone's own Back goes to the list, where the session now is.
  await mobilePage.goBack();
  await expect(mobilePage).toHaveURL(/\/app\/sessions$/);
  await expect(places).toBeVisible();

  // A plan is talked through in Chat, read on a page of its own and accepted onto the Board.
  await newSession.click();
  await pickProject();
  await mobilePage.getByRole('button', { name: 'Plan Tasks' }).click();
  await message.fill('Make the cards denser. Thin out the scrollbars');
  await send.click();
  await expect(mobilePage.getByText(/^Noted \d+ things?\./)).toBeVisible();
  await message.fill('propose it');
  await send.click();
  await mobilePage
    .getByRole('radiogroup', { name: 'Session page' })
    .getByText('Plan Tasks')
    .click();
  await expect(mobilePage.getByText('Board polish')).toBeVisible();
  await mobilePage.getByRole('button', { name: 'Accept', exact: true }).click();
  const accept = mobilePage.getByRole('dialog', { name: 'Accept Plan' });
  await accept.getByRole('button', { name: 'Accept', exact: true }).click();
  await accept.getByRole('button', { name: 'Done' }).click();
  await expect(accept).toBeHidden();
  const taskTitles = async () =>
    Tasks.parse(
      await (
        await request.get(`${daemonUrl}/projects/${projectId}/tasks`, {
          headers: auth,
          maxRetries: 2,
        })
      ).json(),
    ).map((task) => task.title);
  await expect.poll(taskTitles).toContain('Compact card density');

  // A task is filed on the Board of the project the bar names.
  await mobilePage.getByRole('button', { name: 'Back', exact: true }).click();
  await places.getByText('Board').click();
  await mobilePage.getByRole('button', { name: 'New Task', exact: true }).click();
  const newTask = mobilePage.getByRole('dialog', { name: 'New Task' });
  await newTask.getByRole('textbox', { name: 'Title' }).fill('Say which fonts we use');
  await newTask.getByRole('button', { name: 'Create Task' }).click();
  await expect(newTask).toBeHidden();
  await expect.poll(taskTitles).toContain('Say which fonts we use');
});

test("the phone opens a project's own app, its live reload included, by a link that works once", async ({
  request,
}) => {
  const phoneContext = made(phone, 'the phone');
  const app = await startLiveApp();
  const pagesStandIn = await startTlsStandIn({
    fqdn,
    sharePort: made(pagesPort, 'the pages port'),
    login: 'e2e@example.com',
  });
  try {
    const saved = await request.patch(`${daemonUrl}/projects/${projectId}`, {
      headers: auth,
      data: { appUrl: app.url },
    });
    expect(saved.ok()).toBe(true);
    const opened = await request.post(`${daemonUrl}/projects/${projectId}/preview/session`, {
      headers: auth,
      data: { route: '/a%20page' },
    });
    expect(opened.ok()).toBe(true);
    // The browser reaches the stand-in's port, as it does for 10db itself.
    const link = new URL(z.object({ url: z.string() }).parse(await opened.json()).url);
    expect(link.host).toBe(`${fqdn}:${String(pagesPort)}`);
    link.port = String(pagesStandIn.port);

    const preview = await phoneContext.newPage();
    await preview.goto(link.href);
    await expect(preview.getByRole('heading', { name: 'The app at /a%20page' })).toBeVisible();
    await expect(preview.getByText('Live reload is on')).toBeVisible();
    await preview.goto(link.href);
    await expect(
      preview.getByRole('heading', { name: 'Open this page from 10db again' }),
    ).toBeVisible();
    await preview.close();
  } finally {
    await pagesStandIn.close();
    await app.close();
  }
});

test("the phone changes the Mac's own settings, and is told where to sign in to Cloudflare", async ({
  request,
}) => {
  const mobilePage = made(mobile, "the phone's page");
  await mobilePage.goto(new URL('/app/settings/remote-access', mobilePage.url()).href);
  await expect(
    mobilePage.getByText(/Stop Sharing and the port are set in 10db there/),
  ).toBeVisible();
  const staysReachable = async () =>
    z
      .looseObject({ stayReachable: z.boolean() })
      .parse(
        await (await request.get(`${daemonUrl}/sharing`, { headers: auth, maxRetries: 2 })).json(),
      ).stayReachable;
  const stay = mobilePage.getByRole('switch', { name: 'Stay Reachable' });
  await expect(stay).not.toBeChecked();
  await stay.locator('xpath=..').click();
  await expect(stay).toBeChecked();
  await expect.poll(staysReachable).toBe(true);
  await stay.locator('xpath=..').click();
  await expect.poll(staysReachable).toBe(false);

  // The sign-in can't finish here, so the setup offers the address and key alone, and the daemon takes them: nothing
  // answers at this address, and the words are the Mac's.
  await mobilePage.getByRole('button', { name: 'Set Up Review Links' }).click();
  const setup = mobilePage.getByRole('dialog', { name: 'Set Up Review Links' });
  await expect(setup.getByText(/^Sign in to Cloudflare in 10db on /)).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Connect Cloudflare' })).toHaveCount(0);
  await setup.getByRole('textbox', { name: 'Address' }).fill('ftp://router.example');
  await setup.getByLabel('Setup Key').fill('setup-key');
  await setup.getByRole('button', { name: 'Connect mac' }).click();
  await expect(setup.getByText(/router's https address/)).toBeVisible();
  await setup.getByRole('button', { name: 'Close' }).click();
  await expect(setup).toBeHidden();
});

test("another Mac's window adds this one as its host by name and code, and every request then goes to the host", async ({
  page,
  request,
  baseURL,
}) => {
  // Another Mac's window adds this one as its host, in its own Chromium with the shell's host commands answered
  // from here. It types this Mac's name on 4319, which the resolver rule sends to a stand-in carrying the app's
  // origin, so nothing needs to bind 4319.
  const appOrigin = new URL(baseURL ?? '').origin;
  laptopStandIn = await startTlsStandIn({
    fqdn,
    sharePort: made(sharePort, 'the share port'),
    login: 'e2e@example.com',
    windowOrigin: appOrigin,
  });
  laptopBrowser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${fqdn}:4319 127.0.0.1:${String(laptopStandIn.port)}`],
  });
  const laptopContext = await laptopBrowser.newContext({
    baseURL: appOrigin,
    viewport: { width: 1280, height: 900 },
    ignoreHTTPSErrors: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  laptopContext.setDefaultTimeout(20_000);
  const laptop = await laptopContext.newPage();
  // Installed before the window loads, so Retry's check below can pause the window's own retries.
  await laptop.clock.install();
  const shell = await fakeTauriShell(laptop, { url: daemonUrl, token: E2E_TOKEN });
  laptopWindow = {
    context: laptopContext,
    page: laptop,
    shell,
    rail: laptop.getByRole('navigation', { name: 'Sections', exact: true }),
    menu: laptop.getByRole('menu'),
  };
  // One daemon plays both Macs: the laptop's own reads under its own name, or Add Host refuses it as this Mac.
  await laptop.route(`${daemonUrl}/sharing`, async (route) => {
    const response = await route.fetch({ maxRetries: 2 });
    const body = z.looseObject({}).parse(await response.json());
    await route.fulfill({ response, json: { ...body, fqdn: 'laptop.e2e.ts.net' } });
  });
  laptop.on('framenavigated', (frame) => {
    if (frame === laptop.mainFrame()) loads += 1;
  });
  laptop.on('request', (sent) => seen.push({ url: sent.url(), load: loads }));
  laptop.on('websocket', (socket) => seen.push({ url: socket.url(), load: loads }));

  devicesBefore = await deviceIds(request);

  // This Mac makes a code; the window, on its own Mac, opens Add Host in Settings › Host.
  await page.goto('/settings/devices');
  await page.getByRole('button', { name: 'Pair a Device' }).click();
  const pairDialog = page.getByRole('dialog', { name: 'Pair a Device' });
  const hostCode = (
    (await pairDialog.getByLabel(/^Pairing code /).getAttribute('aria-label')) ?? ''
  )
    .replace(/^Pairing code /, '')
    .replace(' ', '');
  expect(hostCode).toMatch(/^[0-9A-Z]{8}$/);
  await laptop.goto('/settings/host');
  await laptop.getByRole('button', { name: 'Add Host' }).click();
  const addHost = laptop.getByRole('dialog', { name: 'Add Host' });
  // A click before the window has counted this Mac's running tasks, or with tasks running, asks first.
  const leaveThisMac = laptop.getByRole('dialog', { name: 'Leave This Mac?' });
  await expect(addHost.or(leaveThisMac)).toBeVisible();
  if (await leaveThisMac.isVisible()) {
    await leaveThisMac.getByRole('button', { name: 'Stop and Add Host' }).click();
  }
  await addHost.getByLabel('Host Name').fill(fqdn);
  expect(seen.some((sent) => onThisMac(sent.url))).toBe(true);
  expect(seen.filter((sent) => onHost(sent.url))).toEqual([]);
  // A wrong code keeps the form, says why and saves nothing.
  await addHost.getByLabel('Code').fill(hostCode === '00000000' ? '11111111' : '00000000');
  await addHost.getByRole('button', { name: 'Add Host' }).click();
  await expect(
    addHost.getByText(`That code didn't work. Make a new one on ${fqdn}.`),
  ).toBeVisible();
  expect(shell.state().hosts).toEqual([]);
  // The right one saves the host and reloads onto it.
  const loadsBeforePairing = loads;
  await addHost.getByLabel('Code').fill(hostCode);
  await addHost.getByRole('button', { name: 'Add Host' }).click();
  await expect.poll(() => shell.state().selected).toBe(hostUrl);
  await expect.poll(() => loads).toBeGreaterThan(loadsBeforePairing);
  await expect(laptop.getByRole('heading', { name: 'Host', exact: true })).toBeVisible();
  await laptop.goto(inboxUrl('&kind=question'));
  await expect(laptop.getByText(stays).first()).toBeVisible();
  // Since the reload, every API request and the stream go to the host, and none to this Mac's own daemon.
  const sinceHost = () => seen.filter((sent) => sent.load > loadsBeforePairing);
  await expect
    .poll(() => sinceHost().some((sent) => sent.url.startsWith(`wss://${fqdn}:4319/events`)))
    .toBe(true);
  expect(sinceHost().some((sent) => sent.url.startsWith(`${hostUrl}/inbox`))).toBe(true);
  expect(sinceHost().filter((sent) => onThisMac(sent.url))).toEqual([]);
  // The token stays in the shell's keeping and the page's memory: never in an address or the page's storage.
  expect(seen.filter((sent) => sent.url.includes('tdb_'))).toEqual([]);
  const stored = await laptop.evaluate(() =>
    [localStorage, sessionStorage]
      .flatMap((storage) =>
        Array.from({ length: storage.length }, (_, index) => {
          const key = storage.key(index) ?? '';
          return `${key}=${storage.getItem(key) ?? ''}`;
        }),
      )
      .join('\n'),
  );
  expect(stored).not.toContain('tdb_');
});

test('the switcher lists the host, a newer host names the older side, This Mac moves off it and Retry reaches it again', async ({
  request,
  baseURL,
}, testInfo) => {
  const appOrigin = new URL(baseURL ?? '').origin;
  const { page: laptop, shell, rail, menu } = made(laptopWindow, "the laptop's window");

  // The rail names the host, and its switcher lists This Mac, the host and Add Host.
  await rail.getByRole('button', { name: 'Host: mac' }).click();
  await expect(menu.getByRole('menuitem', { name: 'This Mac' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'mac', exact: true })).toBeVisible();
  await shot(testInfo, 'switcher');
  await menu.getByRole('menuitem', { name: 'Add Host' }).click();
  await expect(laptop.getByRole('dialog', { name: 'Add Host' })).toBeVisible();
  await shot(testInfo, 'add-host-from-switcher');
  await laptop.keyboard.press('Escape');
  await laptop.goto('/settings/host');
  await expect(laptop.getByText('Connected to mac')).toBeVisible();
  await shot(testInfo, 'settings-host');
  // A host whose 10db speaks a newer protocol says this app is the older side.
  const health = z
    .looseObject({ protocolVersion: z.number() })
    .parse(
      await (await request.get(`${daemonUrl}/health`, { headers: auth, maxRetries: 2 })).json(),
    );
  const newer = { ...health, protocolVersion: health.protocolVersion + 1 };
  await laptop.route(`${hostUrl}/health`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: newer,
          headers: {
            'access-control-allow-origin': appOrigin,
            'content-type': 'application/json',
          },
        })
      : route.continue(),
  );
  await laptop.reload();
  await expect(laptop.getByText("This app is older than mac's 10db.")).toBeVisible();
  // It says how to update: the command to copy, and Use This Mac, whose daemon fetches the update itself.
  await expect(laptop.getByText('make install-app', { exact: true })).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Copy Command' })).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
  await shot(testInfo, 'version-mismatch');
  await laptop.unroute(`${hostUrl}/health`);

  // The switcher's This Mac reloads onto this Mac's own daemon: the rail no longer names the host, and from
  // then on no request goes to it.
  await laptop.goto(inboxUrl('&kind=question'));
  await rail.getByRole('button', { name: 'Host: mac' }).click();
  const loadsBeforeThisMac = loads;
  await menu.getByRole('menuitem', { name: 'This Mac' }).click();
  await expect.poll(() => shell.state().selected).toBeNull();
  await expect.poll(() => loads).toBeGreaterThan(loadsBeforeThisMac);
  await expect(laptop.getByText(stays).first()).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Host: This Mac' })).toBeVisible();
  await expect(laptop.getByText('mac', { exact: true })).toHaveCount(0);
  const sinceThisMac = () => seen.filter((sent) => sent.load > loadsBeforeThisMac);
  expect(sinceThisMac().some((sent) => sent.url.startsWith(`${daemonUrl}/inbox`))).toBe(true);

  // With the stand-in closed, a load onto the host says it is unreachable, never "Starting 10db…".
  const closing = made(laptopStandIn, "the laptop's stand-in");
  const standInPort = closing.port;
  await closing.close();
  laptopStandIn = undefined;
  expect(sinceThisMac().filter((sent) => onHost(sent.url))).toEqual([]);
  // Add Host for the paired host's name shows it, asking for no code, so the host keeps one device for this Mac.
  await rail.getByRole('button', { name: 'Host: This Mac' }).click();
  await menu.getByRole('menuitem', { name: 'Add Host' }).click();
  const addHost = laptop.getByRole('dialog', { name: 'Add Host' });
  const leaveThisMac = laptop.getByRole('dialog', { name: 'Leave This Mac?' });
  await expect(addHost.or(leaveThisMac)).toBeVisible();
  if (await leaveThisMac.isVisible()) {
    await leaveThisMac.getByRole('button', { name: 'Stop and Add Host' }).click();
  }
  await addHost.getByLabel('Host Name').fill(fqdn);
  await expect(addHost.getByText('Already paired with mac')).toBeVisible();
  await expect(addHost.getByLabel('Code')).toHaveCount(0);
  await addHost.getByRole('button', { name: 'Show mac' }).click();
  await expect(laptop.getByRole('heading', { name: 'mac is unreachable' })).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
  await expect(laptop.getByText('Starting 10db…')).toHaveCount(0);
  await shot(testInfo, 'host-unreachable');
  // Back on the same port, Retry reaches the host again. The window also retries every second by itself, and
  // a try already in flight (from the pause's jump, or a focus wake) can reach the host after it is back and
  // connect the window, which takes the Retry button away before the click lands. So the host's /health is
  // refused until the page itself has seen the click, which a flag set in the click's capture phase says: a
  // try can't pass in the gap between the test saying the host is back and the click arriving. The route is
  // in place before the clock pauses, so the try the pause's jump fires is refused too, and the clock stays
  // paused until Retry's try has reached the host. The jump leaves room for the round trip: a pause at a time already past throws.
  const retryClicked = await laptop.evaluateHandle(() => {
    const flag = { value: false };
    document.addEventListener(
      'click',
      () => {
        flag.value = true;
      },
      { capture: true, once: true },
    );
    return flag;
  });
  let reachedHost = false;
  await laptop.route(`${hostUrl}/health`, async (route) => {
    if (!(await retryClicked.evaluate((flag) => flag.value)))
      return route.abort('connectionrefused');
    reachedHost = true;
    return route.continue();
  });
  await laptop.clock.pauseAt(await laptop.evaluate(() => Date.now() + 500));
  laptopStandIn = await startTlsStandIn({
    fqdn,
    sharePort: made(sharePort, 'the share port'),
    login: 'e2e@example.com',
    windowOrigin: appOrigin,
    port: standInPort,
  });
  await laptop.getByRole('button', { name: 'Retry' }).click();
  // The clock is still paused, so a /health that reached the host can only be Retry's own try. Query results
  // reach React through a timer the paused clock holds, so the rail is read only after the clock resumes.
  await expect.poll(() => reachedHost).toBe(true);
  await laptop.clock.resume();
  await expect(rail.getByRole('button', { name: 'Host: mac' })).toBeVisible();
  // A host that went away and came back (as it does for an update) is the same paired host: no code was asked.
  await expect(laptop.getByRole('heading', { name: /^Pair Again with / })).toHaveCount(0);
  expect(shell.state().selected).toBe(hostUrl);
  expect(shell.state().hosts).toHaveLength(1);
  await laptop.unroute(`${hostUrl}/health`);
});

test('what works only on the host says so and offers the host’s way: New Project, Copy Command, Remote Access and Capacity', async ({
  request,
}, testInfo) => {
  const { page: laptop, menu } = made(laptopWindow, "the laptop's window");

  // What works only on the Mac running 10db says so here and offers the host's way. New Project has no folder
  // panel, which would pick a path on this laptop: the path is typed, and the host's daemon inspects it.
  await laptop.getByRole('button', { name: /^Project: / }).click();
  await laptop.getByRole('button', { name: 'New Project' }).click();
  const newProject = laptop.getByRole('dialog', { name: 'New Project' });
  const folderPath = newProject.getByRole('textbox', { name: 'Folder path' });
  await expect(newProject.getByText('A path on mac')).toBeVisible();
  // The modal's focus trap moves focus from a timer after it opens; a fill and Enter that land first would
  // have their focus taken, and Enter would press the close button instead.
  await expect(folderPath).toBeFocused();
  await folderPath.fill(join(E2E_DIR, 'no-such-checkout'));
  await folderPath.press('Enter');
  await expect(newProject.getByText('Nothing is at this path.')).toBeVisible();
  expect(seen.some((sent) => sent.url.startsWith(`${hostUrl}/folders/inspect`))).toBe(true);
  await shot(testInfo, 'remote-new-project');
  await laptop.keyboard.press('Escape');
  // A chat's menu offers only Copy Command, run in a terminal on the host: no app opens on its screen.
  const created = await request.post(`${daemonUrl}/chats`, {
    headers: auth,
    data: { projectId, model: null, tabPosition: 0 },
  });
  expect(created.ok()).toBe(true);
  const chatId = z.looseObject({ id: z.string() }).parse(await created.json()).id;
  await laptop.goto(`/sessions?chat=${chatId}`);
  await laptop.getByRole('option', { selected: true }).click({ button: 'right' });
  await expect(menu.getByRole('menuitem', { name: 'Copy Command' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Open in Terminal' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Copy Command' }).click();
  const copying = laptop.getByRole('dialog', { name: 'Copy Command' });
  await expect(copying.getByText('Run it in a terminal on mac.')).toBeVisible();
  await shot(testInfo, 'remote-copy-command');
  await laptop.keyboard.press('Escape');
  expect((await request.post(`${daemonUrl}/chats/${chatId}/archive`, { headers: auth })).ok()).toBe(
    true,
  );
  // Remote Access has the host's settings, and neither Stop Sharing, which would cut this window off, nor this
  // laptop's own login item.
  await laptop.goto('/settings/remote-access');
  await expect(
    laptop.getByText(/^These are mac's settings\. Stop Sharing and the port are set in 10db there/),
  ).toBeVisible();
  await expect(laptop.getByRole('switch', { name: 'Stay Reachable' })).toBeVisible();
  await expect(laptop.getByRole('switch', { name: 'Open at Login' })).toHaveCount(0);
  const loginItemCalls = await laptop.evaluate(() =>
    (window as unknown as { tauriCalls: TauriCall[] }).tauriCalls.filter((call) =>
      call.cmd.startsWith('plugin:autostart'),
    ),
  );
  expect(loginItemCalls).toEqual([]);
  await expect(laptop.getByRole('button', { name: 'Stop Sharing' })).toHaveCount(0);
  await shot(testInfo, 'remote-access-on-host');
  await laptop.goto('/settings/capacity');
  await expect(laptop.getByText('Tasks at Once on mac').first()).toBeVisible();
  await shot(testInfo, 'remote-capacity');
});

test('a sign-in started from the window runs on the host, opens nothing here, and a keyed account is typed here and kept there', async ({
  request,
}, testInfo) => {
  const { page: laptop, context: laptopContext } = made(laptopWindow, "the laptop's window");

  // A sign-in started here runs on the host, so its drawer says where to finish it and nothing opens on this Mac.
  const claudeId = await createAccount(
    request,
    AccountKind.ClaudeSubscription,
    REMOTE_ACCOUNTS.claude,
  );
  await createAccount(request, AccountKind.CodexSignin, REMOTE_ACCOUNTS.codex);
  await laptop.goto('/settings/accounts');
  const accounts = laptop.getByRole('table', { name: 'Accounts' });
  const nothingOpened = async () => {
    // Read before any navigation, which starts the record again.
    const calls = await laptop.evaluate(
      () => (window as unknown as { tauriCalls: TauriCall[] }).tauriCalls,
    );
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => call.cmd === 'plugin:opener|open_url')).toEqual([]);
    expect(laptopContext.pages()).toHaveLength(1);
  };
  await accounts.getByRole('button', { name: `Open ${REMOTE_ACCOUNTS.claude}` }).click();
  const claude = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.claude });
  await expect(
    claude.getByText('This opens a browser on mac. Finish it there (Screen Sharing).'),
  ).toBeVisible();
  await claude.getByRole('button', { name: 'Connect', exact: true }).click();
  const claudeWaits = claude.getByText(/^Waiting for you to sign in on mac\./);
  await expect(claudeWaits).toBeVisible();
  await nothingOpened();
  await shot(testInfo, 'remote-claude-sign-in');
  // It ends on the host, and the open drawer hears of it with no reload.
  const loadsBeforeEnd = loads;
  expect(
    (await request.delete(`${daemonUrl}/accounts/${claudeId}/connect`, { headers: auth })).ok(),
  ).toBe(true);
  await expect(claudeWaits).toBeHidden();
  await claude.getByRole('button', { name: 'Check Sign-In' }).click();
  await claude.getByRole('button', { name: 'Confirm' }).click();
  await expect(claude).toHaveAccessibleName(`${REMOTE_ACCOUNTS.claude} · builder@example.com`);
  await claude.getByRole('button', { name: 'Close' }).click();
  await expect(
    accounts.getByRole('row', { name: new RegExp(REMOTE_ACCOUNTS.claude) }).getByText('Ready'),
  ).toBeVisible();
  expect(loads).toBe(loadsBeforeEnd);
  // A ChatGPT plan's page calls back to a port on the host: the drawer gives the forward and the link to copy.
  await accounts.getByRole('button', { name: `Open ${REMOTE_ACCOUNTS.codex}` }).click();
  const codex = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.codex });
  await expect(codex.getByText('Sign in on mac', { exact: true })).toBeVisible();
  await expect(codex.getByText(`ssh -N -L 1455:localhost:1455 ${fqdn}`)).toBeVisible();
  await codex.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(codex.getByRole('button', { name: 'Copy Sign-In Link' })).toBeVisible();
  await nothingOpened();
  await shot(testInfo, 'remote-chatgpt-sign-in');
  await codex.getByRole('button', { name: 'Cancel' }).click();
  await expect(codex.getByRole('button', { name: 'Connect', exact: true })).toBeVisible();
  await codex.getByRole('button', { name: 'Close' }).click();
  await expect(codex).toBeHidden();
  // A key is typed here and kept there. Saving one would write the login Keychain, so its request is dropped.
  await laptop.route(/\/accounts\/[^/]+\/secret$/, (route) => route.abort());
  await laptop.getByRole('button', { name: 'Add Account' }).click();
  const addForm = laptop.getByRole('dialog', { name: 'Add Account' });
  await addForm.getByLabel('Kind').click();
  await laptop.getByRole('option', { name: 'Anthropic API key' }).click();
  await addForm.getByRole('textbox', { name: 'Label' }).fill(REMOTE_ACCOUNTS.keyed);
  await addForm.getByRole('textbox', { name: 'Monthly Cap (USD)' }).fill('50');
  await addForm.getByRole('button', { name: 'Create' }).click();
  await expect(addForm).toBeHidden();
  const keyed = laptop.getByRole('dialog', { name: REMOTE_ACCOUNTS.keyed });
  await expect(keyed.getByText("Kept in mac's login Keychain. Never shown again.")).toBeVisible();
  await shot(testInfo, 'remote-keyed-account');
  await keyed.getByLabel('API key', { exact: true }).fill('not-a-key');
  await keyed.getByRole('button', { name: 'Save Secret' }).click();
  await expect(keyed.getByRole('alert')).toContainText("Couldn't reach the daemon");
  const secretsSent = seen.filter((sent) => sent.url.endsWith('/secret'));
  expect(secretsSent.length).toBeGreaterThan(0);
  expect(secretsSent.filter((sent) => !sent.url.startsWith(`${hostUrl}/accounts/`))).toEqual([]);
  await laptop.unroute(/\/accounts\/[^/]+\/secret$/);
});

test('a Plan chat on the host sees a screen the window draws, and the hidden window refuses in its own words', async ({
  page,
}, testInfo) => {
  const { page: laptop } = made(laptopWindow, "the laptop's window");

  // A Plan chat on the host sees a screen the window draws. This Mac's own page goes away, as it would take
  // the request; the window's frame opens at the host's address with no token and reads over the window's.
  await page.goto('about:blank');
  await openNewPlan(laptop);
  const loadsBeforeScreen = loads;
  await laptop.getByRole('textbox', { name: 'Message' }).fill('Please see the board at 900');
  await laptop.keyboard.press('ControlOrMeta+Enter');
  const caption = 'I saw the board: 1 picture.';
  // A refusal fails with its reason, not as a timeout: the daemon answers within 20 s either way.
  const reply = laptop
    .getByText(caption, { exact: true })
    .or(laptop.getByText(/^I could not see it:/));
  await expect(reply).toBeVisible({ timeout: 30_000 });
  await expect(reply).toHaveText(caption, { timeout: 1_000 });
  await expect(laptop.getByRole('img', { name: /The Board at 900×900/ })).toBeVisible();
  const frames = seen.filter(
    (sent) => sent.load >= loadsBeforeScreen && sent.url.includes('render=window'),
  );
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.filter((sent) => !sent.url.includes(encodeURIComponent(hostUrl)))).toEqual([]);
  expect(seen.filter((sent) => sent.url.includes('tdb_'))).toEqual([]);
  await shot(testInfo, 'see-screen-from-window');
  // Out of sight, the window refuses in its own words; the daemon's 20 s limit would give others. Headless
  // Chromium never hides a page, so the page is told it is hidden.
  await laptop.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await laptop.getByRole('textbox', { name: 'Message' }).fill('Please see the board at 900');
  await laptop.keyboard.press('ControlOrMeta+Enter');
  const refusal = laptop.getByText(/^I could not see it:/);
  await expect(refusal).toBeVisible({ timeout: 30_000 });
  await expect(refusal).toHaveText(
    /^I could not see it: 10db's window is hidden, closed or minimised/,
    { timeout: 1_000 },
  );
  await laptop.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
});

test('revoking the window’s Mac brings up Pair Again there, Remove goes back to This Mac, and the phone says when the Mac is out of reach', async ({
  page,
  request,
}, testInfo) => {
  const { page: laptop, shell, rail } = made(laptopWindow, "the laptop's window");
  const mobilePage = made(mobile, "the phone's page");

  await page.goto('/settings/devices');
  const pairDialog = page.getByRole('dialog', { name: 'Pair a Device' });

  // This Mac lists the window's Mac, and revoking it brings up Pair Again there, keeping the host's entry and its
  // Keychain item: a 401 may come from another 10db at the host's address. One device was added, so showing the
  // host through Add Host paired nothing again. The phone's Chromium reads as a Mac too, and both are named
  // "Mac", so its row is found by the device it added.
  await expect(pairDialog).toBeHidden();
  const before = made(devicesBefore, 'the devices before');
  const devicesAfter = await deviceIds(request);
  const added = devicesAfter.filter((id) => !before.includes(id));
  expect(added).toHaveLength(1);
  const macRow = page.locator('tbody tr').nth(devicesAfter.indexOf(added[0] ?? ''));
  await expect(macRow).toContainText('macOS');
  await macRow.getByRole('button', { name: /^Revoke / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click();
  await expect(laptop.getByRole('heading', { name: /^Pair Again with / })).toBeVisible();
  await expect(laptop.getByLabel('Code')).toBeVisible();
  await expect(laptop.getByRole('button', { name: 'Use This Mac' })).toBeVisible();
  await expect(laptop.getByText(/^mac didn't accept this Mac's key\./)).toBeVisible();
  expect(shell.state()).toMatchObject({
    selected: hostUrl,
    paired: [hostUrl],
    rejected: [hostUrl],
  });
  expect(shell.state().hosts.map((host) => host.url)).toEqual([hostUrl]);
  await shot(testInfo, 'pair-again-rejected');
  // Remove drops the host and its key and goes back to This Mac.
  await laptop.getByRole('button', { name: 'Remove mac' }).click();
  await expect.poll(() => shell.state().selected).toBeNull();
  expect(shell.state()).toMatchObject({ hosts: [], paired: [], rejected: [] });
  await expect(rail).toBeVisible();
  // The rail always names the shown Mac, so with the host gone it names This Mac.
  await expect(rail.getByRole('button', { name: /^Host: / })).toHaveCount(1);
  await expect(rail.getByRole('button', { name: 'Host: This Mac' })).toBeVisible();

  // The Mac goes out of the phone's reach: once it has failed for 10 s, the phone says so and what to check.
  const reach = made(standIn, 'the phone stand-in');
  await reach.close();
  standIn = undefined;
  await expect(mobilePage.getByText("Can't reach your Mac")).toBeVisible({ timeout: 30_000 });
});
