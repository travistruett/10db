import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { chromium, expect, type APIRequestContext, type Browser } from '@playwright/test';
import { z } from 'zod';
import { daemonUrl } from './daemon-url';
import { E2E_DATA, E2E_DIR, E2E_TOKEN } from './paths';
import { openNewPlan } from './new-plan-session';
import { test } from './routed-test';
import { auth, createProject } from './shape-project';
import { fakeTauriShell } from './tauri-window';
import { freeLoopbackPort, startTlsStandIn, type TlsStandIn } from './tls-standin';
import { resolveCards, toolsAreInstalled } from './inbox-cards';

// The last core flow 3 step: a card is answered from a phone paired through the share listener. A stand-in for
// `tailscale serve` (tls-standin.ts) and a fake Tailscale CLI (fake-tailscale.mjs) stand between the phone's
// Chromium and the daemon. It has a project of its own and turns sharing off again when it ends.

const PROJECT_NAME = 'e2e-inbox-phone';
const WORKFLOW = '.github/workflows/ci.yml';

test.describe.configure({ mode: 'serial' });

let projectId = '';
const inboxUrl = (search: string) => `/inbox?project=${projectId}${search}`;

test.beforeAll(async ({ request }) => {
  projectId = await createProject(
    request,
    PROJECT_NAME,
    [{ name: 'greeting', globs: ['src/greeting/**'] }],
    { [WORKFLOW]: 'on: push\n' },
  );
});

test.afterAll(async ({ request }) => {
  try {
    await resolveCards(request, [projectId]);
  } finally {
    await stopSharing(request);
  }
});

const Shared = z.looseObject({ state: z.string() });

/** Writes one open question card into the project, as a lane's `ask_human` would. */
function seedQuestion(title: string): void {
  execFileSync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed-question-card.ts',
      resolve(E2E_DATA, '10db.sqlite'),
      JSON.stringify({
        projectId,
        title,
        body: 'Seeded for the phone check.',
        options: [
          { label: 'Yes', description: '' },
          { label: 'No', description: '' },
        ],
      }),
    ],
    { cwd: resolve(import.meta.dirname, '../../daemon'), stdio: 'inherit' },
  );
}

const DeviceIds = z.array(z.looseObject({ id: z.string() }));

/**
 * Turns sharing off and revokes every device. It runs in afterAll whatever the phone test did, so a failure
 * halfway never leaves the share listener on for the specs after it; it tolerates a reply that isn't what it
 * expects, so the cleanup never hides the failure that came first.
 */
async function stopSharing(request: APIRequestContext): Promise<void> {
  const list = await request.get(`${daemonUrl}/devices`, { headers: auth, maxRetries: 2 });
  const devices = DeviceIds.safeParse(list.ok() ? await list.json().catch(() => null) : null);
  for (const device of devices.success ? devices.data : []) {
    await request.delete(`${daemonUrl}/devices/${device.id}`, { headers: auth });
  }
  await request.put(`${daemonUrl}/sharing`, { headers: auth, data: { enabled: false } });
}

test("a card is answered from a phone paired from the bar's Remote access card", async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  // Measured on a busy Mac: 168 s with the phone, the laptop's window and its host-only answers, and about 25 s
  // more for the screen the window draws; the default 120 s scaled by that.
  test.setTimeout(270_000);
  const fqdn = 'mac.e2e.ts.net';
  const title = 'Ship the phone Inbox?';
  // Left open: the Mac's page shows it once it has loaded, which is when "the answered card is gone" means something.
  const stays = 'Hold the phone card for later?';
  seedQuestion(title);
  seedQuestion(stays);

  let standIn: TlsStandIn | undefined;
  let laptopStandIn: TlsStandIn | undefined;
  let browser: Browser | undefined;
  let laptopBrowser: Browser | undefined;
  try {
    // Sharing on, as the Remote Access page does: the name's certificate asked for, then Share.
    const sharePort = await freeLoopbackPort();
    expect((await request.post(`${daemonUrl}/sharing/certificate`, { headers: auth })).ok()).toBe(
      true,
    );
    const shared = await request.put(`${daemonUrl}/sharing`, {
      headers: auth,
      data: { enabled: true, port: sharePort },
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

    await page.setViewportSize({ width: 1280, height: 900 });
    await toolsAreInstalled(page);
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

    const phone = await browser.newContext({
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
    const mobile = await phone.newPage();
    await mobile.goto(`https://${fqdn}:${String(standIn.port)}/app/pair#code=${code}`);
    await expect(mobile.getByRole('heading', { name: /^Paired with/ })).toBeVisible();
    // Notifications come first once paired; with the worker blocked here, the page says why it can't offer them.
    await expect(mobile.getByText(/This browser can’t show notifications here/)).toBeVisible();
    // The dialog on the Mac says who paired, then closes, and the card lists the phone.
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Remote access: on' }).click();
    await expect(remoteCard.getByLabel('Paired devices')).toBeVisible();
    await page.keyboard.press('Escape');
    await mobile.getByRole('link', { name: 'Open Inbox' }).click();
    // The row in the list sheet, not the card's own title, which may already be drawn under the sheet.
    await mobile.getByRole('listbox', { name: 'Inbox' }).getByText(title).click();
    await mobile.getByRole('radio', { name: /Yes/ }).click();
    await mobile.getByRole('button', { name: /^Send Answer/ }).click();
    await expect(mobile.getByText(title)).toHaveCount(0);
    // The Mac sees the same: once its list has loaded (the card left open is in it), the answered card is not.
    await page.goto(inboxUrl('&kind=question'));
    await expect(page.getByText(stays).first()).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(0);

    // Another Mac's window adds this one as its host, in its own Chromium with the shell's host commands answered
    // from here. It types this Mac's name on 4319, which the resolver rule sends to a stand-in carrying the app's
    // origin, so nothing needs to bind 4319.
    const appOrigin = new URL(baseURL ?? '').origin;
    laptopStandIn = await startTlsStandIn({
      fqdn,
      sharePort,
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
    // One daemon plays both Macs: the laptop's own reads under its own name, or Add Host refuses it as this Mac.
    await laptop.route(`${daemonUrl}/sharing`, async (route) => {
      const response = await route.fetch({ maxRetries: 2 });
      const body = z.looseObject({}).parse(await response.json());
      await route.fulfill({ response, json: { ...body, fqdn: 'laptop.e2e.ts.net' } });
    });
    // Every request and socket the window opens, with the load it came from.
    const seen: { readonly url: string; readonly load: number }[] = [];
    let loads = 0;
    laptop.on('framenavigated', (frame) => {
      if (frame === laptop.mainFrame()) loads += 1;
    });
    laptop.on('request', (sent) => seen.push({ url: sent.url(), load: loads }));
    laptop.on('websocket', (socket) => seen.push({ url: socket.url(), load: loads }));
    const hostUrl = `https://${fqdn}:4319`;
    const daemonHost = new URL(daemonUrl).host;
    const onThisMac = (url: string) => new URL(url).host === daemonHost;
    const onHost = (url: string) => new URL(url).host === `${fqdn}:4319`;

    const deviceIds = async () =>
      DeviceIds.parse(
        await (await request.get(`${daemonUrl}/devices`, { headers: auth, maxRetries: 2 })).json(),
      ).map((device) => device.id);
    const devicesBefore = await deviceIds();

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
    // Shown to the builder with the pull request, not asserted on.
    const shot = async (name: string) => {
      const path = testInfo.outputPath(`${name}.png`);
      await laptop.screenshot({ path });
      await testInfo.attach(name, { path, contentType: 'image/png' });
    };

    // The rail names the host, and its switcher lists This Mac, the host and Add Host.
    const rail = laptop.getByRole('navigation', { name: 'Sections' });
    await rail.getByRole('button', { name: 'Host: mac' }).click();
    const menu = laptop.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'This Mac' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'mac', exact: true })).toBeVisible();
    await shot('switcher');
    await menu.getByRole('menuitem', { name: 'Add Host' }).click();
    await expect(laptop.getByRole('dialog', { name: 'Add Host' })).toBeVisible();
    await shot('add-host-from-switcher');
    await laptop.keyboard.press('Escape');
    await laptop.goto('/settings/host');
    await expect(laptop.getByText('Connected to mac')).toBeVisible();
    await shot('settings-host');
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
    await shot('version-mismatch');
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
    const standInPort = laptopStandIn.port;
    await laptopStandIn.close();
    laptopStandIn = undefined;
    expect(sinceThisMac().filter((sent) => onHost(sent.url))).toEqual([]);
    // Add Host for the paired host's name shows it, asking for no code, so the host keeps one device for this Mac.
    await rail.getByRole('button', { name: 'Host: This Mac' }).click();
    await menu.getByRole('menuitem', { name: 'Add Host' }).click();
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
    await shot('host-unreachable');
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
      sharePort,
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
    await laptop.unroute(`${hostUrl}/health`);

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
    await shot('remote-new-project');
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
    await shot('remote-copy-command');
    await laptop.keyboard.press('Escape');
    expect(
      (await request.post(`${daemonUrl}/chats/${chatId}/archive`, { headers: auth })).ok(),
    ).toBe(true);
    // Remote Access is the host's own: one line, and no switch that would cut this window off.
    await laptop.goto('/settings/remote-access');
    await expect(laptop.getByText(/^Remote Access is set on mac itself/)).toBeVisible();
    await shot('remote-access-on-host');
    await laptop.goto('/settings/capacity');
    await expect(laptop.getByText('Tasks at Once on mac').first()).toBeVisible();
    await shot('remote-capacity');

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
    await shot('see-screen-from-window');
    // Later specs open Sessions on its first session, so the chat this one made is archived.
    const chats = z
      .array(z.looseObject({ id: z.string(), projectId: z.string() }))
      .parse(
        await (
          await request.get(`${daemonUrl}/chats?open=1`, { headers: auth, maxRetries: 2 })
        ).json(),
      );
    for (const chat of chats.filter((c) => c.projectId === projectId))
      await request.post(`${daemonUrl}/chats/${chat.id}/archive`, { headers: auth });
    await page.goto('/settings/devices');

    // This Mac lists the window's Mac, and revoking it brings up Pair Again there, keeping the host's entry and its
    // Keychain item: a 401 may come from another 10db at the host's address. One device was added, so showing the
    // host through Add Host paired nothing again. The phone's Chromium reads as a Mac too, and both are named
    // "Mac", so its row is found by the device it added.
    await expect(pairDialog).toBeHidden();
    const devicesAfter = await deviceIds();
    const added = devicesAfter.filter((id) => !devicesBefore.includes(id));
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
    await shot('pair-again-rejected');
    // Remove drops the host and its key and goes back to This Mac.
    await laptop.getByRole('button', { name: 'Remove mac' }).click();
    await expect.poll(() => shell.state().selected).toBeNull();
    expect(shell.state()).toMatchObject({ hosts: [], paired: [], rejected: [] });
    await expect(rail).toBeVisible();
    await expect(rail.getByRole('button', { name: /^Host: / })).toHaveCount(0);

    // The Mac goes out of the phone's reach: once it has failed for 10 s, the phone says so and what to check.
    await standIn.close();
    standIn = undefined;
    await expect(mobile.getByText("Can't reach your Mac")).toBeVisible({ timeout: 30_000 });
  } finally {
    await laptopBrowser?.close();
    await laptopStandIn?.close();
    await browser?.close();
    await standIn?.close();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});
