const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

test('dictionary lookup races, manual export, keyboard focus and screenshot failure', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<title>Fixture video title</title><video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      window.requests = []; window.resolvers = [];
      window.pauseCalls = 0; window.playCalls = 0;
      const video = document.querySelector('video');
      video.pause = () => { window.pauseCalls++; }; video.play = () => { window.playCalls++; return Promise.resolve(); };
      window.browser = { runtime: {
        onMessage: { addListener(fn) { window.extensionMessage = fn; } },
        sendMessage(request) {
          window.requests.push(request);
          return request.action === 'lookup' ? new Promise(resolve => window.resolvers.push(resolve)) : Promise.resolve({ ok: true });
        }
      } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'fixture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nFirst second\n') });
    await page.getByRole('button', { name: 'First', exact: true }).click();
    const dictionary = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await dictionary.waitFor();
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dictionary.getByRole('button', { name: 'Close', exact: true }).evaluate(node => node.getRootNode().activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dictionary.getByRole('button', { name: 'Speak', exact: true }).evaluate(node => node.getRootNode().activeElement === node), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'second', exact: true }).click();
    await page.evaluate(() => window.resolvers[0]({ ok: true, result: { definition: 'Stale definition', translation: 'old' } }));
    assert.equal(await page.getByText('Stale definition', { exact: true }).count(), 0);
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.waitFor();
    assert.equal(await panel.locator('[name=word]').inputValue(), 'second');
    assert.equal(await panel.locator('[name=source]').inputValue(), 'Fixture video title');
    await panel.locator('[name=definition]').fill('My manual definition');
    await page.evaluate(() => window.resolvers[1]({ ok: true, result: { definition: 'Late definition', translation: 'late' } }));
    assert.equal(await panel.locator('[name=definition]').inputValue(), 'My manual definition');
    assert.equal(await panel.locator('[name=translation]').inputValue(), 'late', 'late lookup fills untouched fields without overwriting edits');
    await panel.locator('[name=sentence]').fill('Line one');
    await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('Line two');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Line one\nLine two');
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export').length), 0);
    await panel.locator('input[type=checkbox]').check();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await panel.getByText('Screenshot unavailable; export was not sent', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export').length), 0);
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(request => request.action === 'export'));
    const request = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    assert.equal(request.definition, 'My manual definition');
    assert.equal(request.word, 'second');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => window.pauseCalls), 2);
    assert.equal(await page.evaluate(() => window.playCalls), 0, 'closing dictionary/export must not restart playback');
  } finally { await browser.close(); }
});
