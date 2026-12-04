const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

test('popup stays content-sized with narrow and oversized initial viewports', async () => {
  const browser = await (process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] }));
  try {
    const page = await browser.newPage({ viewport: { width: 32, height: 600 } });
    await page.route('http://subplayer.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
    });
    await page.addInitScript(() => {
      window.browser = {
        storage: { local: {
          get: async () => ({ subtitleAppearance: { size: 96, width: 10, fontFamily: 'Arial'.repeat(24) } }),
          set: async () => {}
        } },
        tabs: { query: async () => [{ id: 1, url: 'https://example.test/' }] }
      };
    });
    await page.goto('http://subplayer.test/popup.html');
    await page.locator('#appearance-size').waitFor();
    for (const width of [32, 420, 800]) {
      await page.setViewportSize({ width, height: 600 });
      const sizes = await page.evaluate(() => ({
        root: document.documentElement.getBoundingClientRect().width,
        maxWidth: getComputedStyle(document.documentElement).maxWidth,
        overflow: getComputedStyle(document.documentElement).overflowX,
        body: document.body.getBoundingClientRect().width,
        bodyHeight: document.body.getBoundingClientRect().height,
        bodyOverflow: getComputedStyle(document.body).overflowX,
        main: document.querySelector('main').getBoundingClientRect().width,
        action: document.querySelector('.quick-actions button').getBoundingClientRect().width
      }));
      assert.equal(sizes.root, 420, 'the browser can measure the requested popup width before resizing its viewport');
      assert.equal(sizes.maxWidth, '420px', 'popup intrinsic sizing has an upper bound');
      assert.equal(sizes.overflow, 'hidden', 'overflow cannot request an oversized browser popup');
      assert.equal(sizes.body, 420);
      assert.equal(sizes.bodyOverflow, 'hidden');
      assert.ok(sizes.bodyHeight <= 600, 'settings scroll inside the panel');
      assert.ok(sizes.main <= 420 && sizes.main >= 400);
      assert.ok(sizes.action > 100, 'controls do not collapse into a narrow strip');
    }
  } finally { await browser.close(); }
});
