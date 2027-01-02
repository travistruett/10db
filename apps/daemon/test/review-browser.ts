import { chromium } from 'playwright-core';

/**
 * A new reviewer opens exactly the URL Create returned, without a cookie or a second chance to
 * reinterpret its fragment. The CI job supplies the host's browser.
 */
export async function reviewInBrowser(
  executablePath: string,
  url: string,
  mode: 'pick' | 'phone',
): Promise<void> {
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage(
      mode === 'phone' ? { viewport: { width: 390, height: 844 } } : {},
    );
    page.setDefaultTimeout(12_000);
    // A navigation error would otherwise print the private URL.
    await page.goto(url).catch(() => {
      throw new Error('The review link did not open');
    });
    const preview = page.frameLocator('iframe[title="Preview"]');
    const heading = preview.getByRole('heading', { name: 'Settings' });
    await heading.waitFor();
    // On a phone the notes are a sheet over the page, closed until they are asked for.
    if (mode === 'phone') await page.getByRole('button', { name: 'Write a Note' }).click();
    if (mode === 'pick') {
      await page.getByRole('button', { name: 'Select', exact: true }).click();
      const picked = page.locator('#pick-chip');
      // Safari on an iPhone can send a tap's click to the app with no press before it.
      const box = await heading.boundingBox();
      if (box === null) throw new Error('The heading is not on the page');
      await heading.dispatchEvent('click', {
        clientX: box.x + 4,
        clientY: box.y + 4,
        detail: 1,
      });
      await picked.waitFor();
      await page.getByRole('button', { name: 'Remove the selection' }).click();
      await heading.click();
      await picked.waitFor();
      await page.getByRole('button', { name: 'Remove the selection' }).click();
      // The box drawn round the heading is what goes.
      await page.mouse.move(box.x - 4, box.y - 4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height + 4, { steps: 4 });
      await page.mouse.up();
      await picked.filter({ hasText: 'The area with' }).waitFor();
    }
    await page.getByRole('textbox').fill('Please rename the heading.');
    await page.getByRole('button', { name: 'Add Note' }).click();
    await page.getByRole('button', { name: 'Send Feedback' }).click();
    await page.getByRole('button', { name: 'Note Sent' }).waitFor();
  } finally {
    await browser.close();
  }
}
