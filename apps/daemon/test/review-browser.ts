import { chromium } from 'playwright-core';

/**
 * A new reviewer opens exactly the URL Create returned, without a cookie or a second chance to
 * reinterpret its fragment. The e2e job supplies the browser installed for the desktop's suite.
 */
export async function reviewInBrowser(
  executablePath: string,
  url: string,
  mode: 'pick' | 'plain',
): Promise<void> {
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    // A navigation error would otherwise print the private URL.
    await page.goto(url).catch(() => {
      throw new Error('The review link did not open');
    });
    const preview = page.frameLocator('iframe[title="Preview"]');
    const heading = preview.getByRole('heading', { name: 'Settings' });
    await heading.waitFor();
    if (mode === 'pick') {
      await page.getByRole('button', { name: 'Select on Page' }).click();
      await heading.click();
      await page.locator('#pick-chip').waitFor();
    }
    await page.getByRole('textbox').fill('Please rename the heading.');
    await page.getByRole('button', { name: 'Add Note' }).click();
    await page.getByRole('button', { name: 'Send feedback' }).click();
    await page.getByText('Sent.', { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
}
