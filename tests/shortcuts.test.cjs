const { test } = require('node:test');
const assert = require('node:assert/strict');
const { firefox, chromium } = require('playwright');

test('remapped shortcuts update live, respect editors and stay scoped to a player or card', async t => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox' ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.setContent('<input id="edit"><video style="width:640px;height:360px"></video>');
  await page.evaluate(() => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'currentTime', { value: 1, writable: true });
    Object.defineProperty(video, 'duration', { value: 10 });
    window.calls = [];
    window.browser = {
      storage: { local: { get: async () => ({ playerShortcuts: { controls: 'Alt+K', next: 'Alt+N', quickExport: 'Alt+E' } }) },
        onChanged: { addListener(fn) { window.updatePrefs = fn; } } },
      runtime: { sendMessage: async message => { calls.push(message.action); return { ok: true, result: {} }; } }
    };
  });
  for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
  const controls = page.getByRole('button', { name: 'Import', exact: true });
  await page.locator('#edit').press('Alt+k');
  assert.equal(await controls.isVisible(), false);
  await page.locator('#edit').blur();
  await page.keyboard.press('Alt+Shift+O');
  assert.equal(await controls.isVisible(), false);
  await page.keyboard.press('Alt+k'); await controls.waitFor();
  await page.locator('input[type=file]').setInputFiles({ name: 't.srt', mimeType: 'text/plain', buffer: Buffer.from(
    '1\n00:00:00,000 --> 00:00:02,000\nFirst.\n\n2\n00:00:04,000 --> 00:00:06,000\nNext.\n') });
  await page.locator('.caption .word').first().waitFor();
  await page.keyboard.press('Alt+n');
  assert.equal(await page.locator('video').evaluate(video => video.currentTime), 4);
  await page.evaluate(() => updatePrefs({ playerShortcuts: { newValue: { controls: 'Alt+H', quickExport: 'Alt+E' } } }, 'local'));
  await page.keyboard.press('Alt+e');
  assert.ok(!await page.evaluate(() => calls.includes('export')));
  await page.locator('.caption .word').first().click();
  await page.locator('.menu .anki').waitFor();
  await page.keyboard.press('Control+Shift+Enter');
  assert.ok(!await page.evaluate(() => calls.includes('export')));
  await page.keyboard.press('Alt+e');
  await page.waitForFunction(() => calls.includes('export'));
});
