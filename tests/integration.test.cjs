const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

test('manifest modules integrate site drag, fullscreen, highlight colors and local prefetch', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox' ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route('https://video.test/**', route => route.fulfill({ contentType: 'text/html', body: '<div><video style="width:850px;height:540px"></video></div>' }));
    await page.goto('https://video.test/watch');
    await page.evaluate(() => {
      const settings = window.saved = { subtitleAppearance: { size: 30, wordColor: '#123456', phraseColor: '#654321' }, subtitleAppearanceFullscreen: { size: 48 } };
      window.requests = [];
      window.browser = { storage: { local: { get: async () => structuredClone(settings), set: async value => Object.assign(settings, value) }, onChanged: { addListener() {} } },
        runtime: { onMessage: { addListener(fn) { window.receive = fn; } }, sendMessage: async msg => { requests.push(msg); return { ok: true, result: {} }; } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'sample.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:08,000\nFresh green apples.\n') });
    await page.waitForFunction(() => requests.some(m => m.action === 'prefetch'));
    assert.deepEqual(await page.evaluate(() => requests.map(m => m.action)), ['prefetch']);
    const word = page.locator('.word').first();
    await word.hover();
    const box = await word.boundingBox();
    await page.keyboard.down('Alt'); await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y - 60); await page.mouse.up(); await page.keyboard.up('Alt');
    await page.waitForFunction(() => saved.subtitlePositions?.['video.test']?.y < 0);
    await page.evaluate(() => receive({ action: 'resetPosition' }));
    assert.deepEqual(await page.evaluate(() => saved.subtitlePositions), {});
    assert.equal(await word.evaluate(el => getComputedStyle(el).fontSize), '30px');
    await page.evaluate(() => {
      Object.defineProperty(document, 'fullscreenElement', { value: document.querySelector('video').parentElement, configurable: true });
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    assert.equal(await word.evaluate(el => getComputedStyle(el).fontSize), '48px');
    await page.evaluate(() => { delete document.fullscreenElement; document.dispatchEvent(new Event('fullscreenchange')); });
    await word.click();
    const color = () => word.evaluate(el => getComputedStyle(el, '::before').borderTopColor);
    assert.equal(await color(), 'rgb(18, 52, 86)');
    assert.ok(await page.evaluate(() => performance.getEntriesByName('subplayer:click-to-card').at(-1).duration >= 0));
    await page.locator('.word').last().click({ modifiers: ['Shift'] });
    assert.ok(await page.locator('.word.selected').count() > 1);
    assert.equal(await color(), 'rgb(18, 52, 86)', 'phrase selection uses the same color as a single word');
  } finally { await browser.close(); }
});
