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
      await heading.click();
      await page.locator('#pick-chip').waitFor();
    }
    await page.getByRole('textbox').fill('Please rename the heading.');
    await page.getByRole('button', { name: 'Add Note' }).click();
    await page.getByRole('button', { name: 'Send Feedback' }).click();
    await page.getByText('Sent.', { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
}
