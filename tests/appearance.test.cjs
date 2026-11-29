const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}

test('icon popup loads saved appearance, previews edits, persists, resets and sends actions', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 420, height: 600 } });
    await page.route('http://subplayer.test/**', async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
    });
    await page.addInitScript(() => {
      window.saved = JSON.parse(sessionStorage.getItem('saved') || 'null') || { subtitleAppearance: { size: 42, color: '#aabbcc' } };
      window.messages = [];
      window.browser = {
        storage: { local: {
          get: async () => window.saved,
          set: async value => { window.saved = structuredClone(value); sessionStorage.setItem('saved', JSON.stringify(value)); }
        } },
        tabs: {
          query: async () => [{ id: 7 }],
          sendMessage: async (id, message) => { window.messages.push({ id, message }); return { ok: true }; }
        }
      };
    });
    await page.goto('http://subplayer.test/popup.html');
    const size = page.getByLabel('Subtitle Size', { exact: true });
    await size.waitFor();
    assert.equal(await size.inputValue(), '42');
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).color), 'rgb(170, 187, 204)');
    await size.evaluate(el => { el.value = '48'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.getByRole('status').filter({ hasText: 'Appearance saved' }).waitFor();
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 48);
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).fontSize), '48px');
    await page.reload();
    await size.waitFor();
    assert.equal(await size.inputValue(), '48');
    await page.getByLabel('Second subtitle language', { exact: true }).selectOption('ru');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.secondaryLanguage), 'ru');
    await page.getByLabel('Subtitle Text Alignment', { exact: true }).selectOption('left');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.textAlignment), 'left');
    assert.equal(await page.locator('.preview').evaluate(el => getComputedStyle(el).textAlign), 'left');
    await page.getByLabel('Subtitle blur', { exact: true }).check();
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.blur), true);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    assert.equal(await size.inputValue(), '34');
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.blur), false);
    await page.getByRole('button', { name: 'Toggle subtitles' }).click();
    await page.waitForFunction(() => window.messages.length === 1);
    assert.deepEqual(await page.evaluate(() => window.messages[0]), { id: 7, message: { action: 'toggle' } });
    await page.evaluate(() => { window.close = () => {}; });
    await page.getByRole('button', { name: 'Player controls' }).click();
    await page.waitForFunction(() => window.messages.length === 2);
    assert.deepEqual(await page.evaluate(() => window.messages[1].message), { action: 'settings', open: true });
    await page.evaluate(() => { window.browser.tabs.sendMessage = async () => { throw new Error('No receiver'); }; });
    await page.getByRole('button', { name: 'Toggle subtitles' }).click();
    await page.getByRole('status').filter({ hasText: 'Unavailable on this page' }).waitFor();
  } finally { await browser.close(); }
});

test('stored appearance and storage changes update in-video captions without playback UI', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<main></main>');
    await page.evaluate(() => {
      window.browser = { storage: {
        local: { get: async () => ({ subtitleAppearance: { size: 40, width: 80, alignment: 'top', topOffset: 30 } }) },
        onChanged: { addListener(fn) { window.storageChanged = fn; } }
      }, runtime: { onMessage: { addListener(fn) { window.extensionMessage = fn; } } } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    assert.equal(await page.evaluate(() => window.extensionMessage({ action: 'toggle' })), undefined);
    await page.evaluate(() => { const video = document.createElement('video'); video.style.cssText = 'width:640px;height:360px'; document.body.append(video); });
    await page.locator('input[type=file]').setInputFiles({ name: 'fixture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nAppearance sample\n') });
    const caption = page.locator('.caption');
    await page.getByRole('button', { name: 'Appearance', exact: true }).waitFor();
    assert.equal(await caption.evaluate(el => el.style.fontSize), '40px');
    assert.equal(await caption.evaluate(el => el.style.width), '80%');
    assert.equal(await caption.evaluate(el => el.style.top), '30px');
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: { newValue: { color: '#ff3388', size: 28, bottomOffset: 17, backgroundOpacity: 0.5, blur: true, textAlignment: 'right' } } }, 'local'));
    assert.equal(await caption.evaluate(el => getComputedStyle(el).color), 'rgb(255, 51, 136)');
    assert.equal(await caption.evaluate(el => el.style.fontSize), '28px');
    assert.equal(await caption.evaluate(el => el.style.bottom), '17px');
    assert.equal(await caption.evaluate(el => el.style.top), '');
    assert.equal(await caption.evaluate(el => getComputedStyle(el).textAlign), 'right');
    assert.equal(await caption.evaluate(el => el.style.getPropertyValue('--subtitle-background')), 'rgba(0, 0, 0, 0.5)');
    assert.equal(await page.locator('.bar').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => window.extensionMessage({ action: 'settings', open: true })), { ok: true });
    assert.equal(await page.locator('.bar').isVisible(), true);
    await page.evaluate(() => window.storageChanged({ subtitleAppearance: {} }, 'local'));
    assert.equal(await caption.evaluate(el => el.style.fontSize), '34px');
  } finally { await browser.close(); }
});
