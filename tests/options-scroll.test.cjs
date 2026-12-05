const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

test('settings panel frames and save bar scroll with the document', async () => {
  const browser = await (process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] }));
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 720 } });
    await page.route('http://options.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
    });
    await page.addInitScript(() => {
      window.browser = {
        storage: { local: { get: async () => ({}), set: async () => {} } },
        tabs: { query: async () => [] }
      };
    });
    await page.goto('http://options.test/options.html');
    await page.locator('#appearance-size-value').waitFor();
    const measure = () => page.evaluate(() => Object.fromEntries(
      ['#general', '.appearance-editor .group', '.preview-card', '#dictionaries', '#anki', '#services', '.save-bar'].map(selector => {
        const element = document.querySelector(selector);
        const bounds = element.getBoundingClientRect();
        return [selector, { top: bounds.top + scrollY, left: bounds.left, width: bounds.width, height: bounds.height, position: getComputedStyle(element).position }];
      })
    ));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 720 });
      await page.evaluate(() => scrollTo(0, 0));
      const initial = await measure();
      for (const offset of [250, 600, 1400, 2100, 0]) {
        await page.evaluate(y => scrollTo(0, y), offset);
        const current = await measure();
        for (const [selector, bounds] of Object.entries(initial)) {
          assert.equal(current[selector].position, 'static', `${selector} is not floating at ${width}px`);
          for (const property of ['top', 'left', 'width', 'height']) {
            assert.ok(Math.abs(current[selector][property] - bounds[property]) < 1, `${selector} ${property} stays stable while scrolling at ${width}px`);
          }
        }
      }
      assert.equal(await page.locator('.sidebar').evaluate(element => getComputedStyle(element).position), 'sticky', 'section navigation remains available');
    }
  } finally { await browser.close(); }
});
