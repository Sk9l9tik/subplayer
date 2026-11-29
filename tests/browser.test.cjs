const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

const executablePath = process.env.SUBPLAYER_CHROMIUM;

test('imported subtitle delay and returning to site captions stay local to each video', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<video style="width:600px;height:300px"></video><video style="width:600px;height:300px"></video>');
    await page.evaluate(() => {
      window.browser = { runtime: { onMessage: { addListener(fn) { window.extensionMessage = fn; } } } };
      document.querySelectorAll('video').forEach((video, index) => {
        const track = new EventTarget();
        Object.assign(track, { kind: 'subtitles', mode: 'showing', cues: [{}], activeCues: [{ text: 'Site ' + index }] });
        const list = new EventTarget();
        Object.assign(list, { 0: track, length: 1 });
        Object.defineProperty(video, 'textTracks', { value: list });
      });
    });
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    await page.addScriptTag({ path: 'extension/appearance.js' });
    await page.addScriptTag({ path: 'extension/content.js' });
    const picker = page.locator('input[type=file]').first();
    const delay = page.getByLabel('Subtitle delay (seconds)', { exact: true }).first();
    const site = page.getByRole('button', { name: 'Use site captions', exact: true }).first();
    assert.equal(await site.isVisible(), false);
    const subtitles = { name: 'timing.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:04,000\nImported cue\n') };
    await page.evaluate(() => { document.querySelector('video').currentTime = 2.5; });
    await picker.setInputFiles(subtitles);
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.equal(await page.locator('.bar').first().isVisible(), false);
    await page.keyboard.press('Alt+Shift+O');
    await delay.fill('1');
    await delay.dispatchEvent('change');
    assert.equal(await page.locator('.caption').first().isVisible(), false, 'positive delay moves cues later immediately while paused');
    assert.equal(await page.locator('.caption').nth(1).textContent(), 'Site 1');
    await page.evaluate(() => { const video = document.querySelector('video'); video.currentTime = 3; video.dispatchEvent(new Event('seeked')); });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    await delay.fill('-1');
    await delay.dispatchEvent('change');
    assert.equal(await page.locator('.caption').first().isVisible(), false, 'negative delay moves the exclusive cue end earlier');
    await page.evaluate(() => { const video = document.querySelector('video'); video.currentTime = 1; video.dispatchEvent(new Event('timeupdate')); });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    for (const invalid of ['3601', '0.05']) {
      await delay.fill(invalid);
      await delay.dispatchEvent('change');
      assert.equal(await delay.inputValue(), '-1', 'invalid offsets must restore the last valid value');
    }
    await delay.fill('');
    await delay.dispatchEvent('change');
    await page.evaluate(() => document.querySelector('video').dispatchEvent(new Event('timeupdate')));
    assert.equal(await page.getByRole('button', { name: 'Imported', exact: true }).isVisible(), true, 'empty delay must preserve last valid offset');
    await page.getByRole('button', { name: 'Hide', exact: true }).first().click();
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    await picker.setInputFiles({ name: 'bad.srt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
    await page.getByText('No valid SRT/VTT cues found', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Imported', exact: true }).isVisible(), true);
    await picker.setInputFiles(subtitles);
    await page.getByText('Imported 1 cues', { exact: true }).waitFor();
    assert.equal(await delay.inputValue(), '0', 'successful replacement resets delay');
    assert.equal(await page.locator('.caption').first().isVisible(), false);
    await site.click();
    assert.equal(await site.isVisible(), false);
    assert.equal(await page.locator('.caption').first().textContent(), 'Site 0', 'site caption is restored immediately');
    await page.evaluate(() => { const video = document.querySelector('video'); video.currentTime = 3; video.dispatchEvent(new Event('timeupdate')); video.dispatchEvent(new Event('seeked')); });
    assert.equal(await page.locator('.caption').first().textContent(), 'Site 0', 'old imported listener must not overwrite site caption');
    await picker.setInputFiles(subtitles);
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.equal(await delay.inputValue(), '0');
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => { document.querySelector('video').style.width = '320px'; });
    await page.waitForFunction(() => {
      const shadow = document.querySelector('video').__subplayerState.shadow;
      const bar = shadow.querySelector('.bar').getBoundingClientRect();
      const caption = shadow.querySelector('.caption').getBoundingClientRect();
      return bar.right <= innerWidth && caption.bottom <= bar.top;
    });
    await page.getByRole('button', { name: 'Hide', exact: true }).first().click();
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.locator('.caption').first().evaluate(caption => {
      const rect = caption.getBoundingClientRect(); const video = document.querySelector('video').getBoundingClientRect();
      return rect.left >= video.left && rect.right <= video.right && rect.bottom <= video.bottom;
    }), true, 'captions stay inside the video after toggling');
    const layout = await page.locator('.bar').first().evaluate(bar => ({ width: bar.clientWidth, content: bar.scrollWidth }));
    assert.ok(layout.content <= layout.width + 1, 'toolbar controls must fit a narrow player');
    await page.evaluate(() => {
      File.prototype.text = function () { return new Promise(resolve => { window.finishImport = () => resolve('1\n00:00:00,000 --> 00:00:10,000\nStale import\n'); }); };
    });
    await picker.setInputFiles(subtitles);
    await page.waitForFunction(() => typeof window.finishImport === 'function');
    await site.click();
    await page.evaluate(async () => { window.finishImport(); await new Promise(resolve => setTimeout(resolve, 0)); });
    assert.equal(await page.locator('.caption').first().textContent(), 'Site 0', 'pending import must not override a return to site captions');
    assert.equal(await site.isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
test('overlay: import, lookup, export edits, cue transitions, toggle and cleanup', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setContent('<video style="width:800px;height:450px"></video>');
    await page.evaluate(() => {
      window.requests = [];
      window.pauseCalls = 0;
      document.querySelector('video').pause = () => { window.pauseCalls++; };
      window.browser = { runtime: {
        onMessage: { addListener(fn) { window.extensionMessage = fn; } },
        async sendMessage(request) {
          window.requests.push(request);
          return request.action === 'lookup'
            ? { ok: true, result: { word: request.word, definition: 'A test definition', translation: 'перевод', sentenceTranslation: 'Предложение', ipa: '/test/', level: 'B1' } }
            : { ok: true, result: { exported: true } };
        }
      } };
    });
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    await page.addScriptTag({ path: 'extension/appearance.js' });
    await page.addScriptTag({ path: 'extension/content.js' });
    const picker = page.locator('input[type=file]');
    await picker.setInputFiles({ name: 'sample.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nHello world\n\n2\n00:00:03,000 --> 00:00:05,000\nAnother line\n') });
    await page.getByRole('button', { name: 'Hello', exact: true }).waitFor();
    const sameNode = await page.getByRole('button', { name: 'Hello', exact: true }).elementHandle();
    await page.evaluate(() => document.querySelector('video').dispatchEvent(new Event('timeupdate')));
    assert.equal(await sameNode.evaluate(node => node.isConnected), true, 'unchanged captions should retain DOM');
    await page.getByRole('button', { name: 'Hello', exact: true }).click();
    const dictionary = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await dictionary.waitFor();
    assert.equal(await page.evaluate(() => window.pauseCalls), 1, 'word click pauses playback');
    await page.waitForFunction(() => window.requests.length === 1);
    await dictionary.getByText('A test definition', { exact: true }).waitFor();
    await dictionary.getByText('перевод', { exact: true }).waitFor();
    await dictionary.getByText('/test/', { exact: true }).waitFor();
    await dictionary.getByText('B1', { exact: true }).waitFor();
    assert.equal(await dictionary.locator('mark').textContent(), 'Hello');
    await page.evaluate(() => { const video = document.querySelector('video'); video.currentTime = 3; video.dispatchEvent(new Event('timeupdate')); });
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    await page.getByRole('dialog', { name: 'Anki Export', exact: true }).waitFor();
    assert.equal(await page.locator('[name=sentence]').inputValue(), 'Hello world', 'menu keeps selected context');
    assert.equal(await page.locator('[name=definition]').inputValue(), 'A test definition');
    assert.equal(await page.locator('[name=translation]').inputValue(), 'перевод');
    assert.equal(await page.locator('[name=sentenceTranslation]').inputValue(), 'Предложение');
    await page.locator('[name=definition]').fill('edited definition');
    await page.locator('[name=tags]').fill('video, mine');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(r => r.action === 'export'));
    const exported = await page.evaluate(() => window.requests.find(r => r.action === 'export'));
    assert.equal(exported.definition, 'edited definition');
    assert.equal(exported.sentence, 'Hello world');
    assert.deepEqual(exported.tags, ['video', 'mine']);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => { const banner = document.createElement('div'); banner.id = 'banner'; banner.style.height = '80px'; document.body.prepend(banner); });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.root.getBoundingClientRect().top === document.querySelector('video').getBoundingClientRect().top);
    await page.evaluate(() => document.querySelector('#banner').remove());
    await page.evaluate(() => { document.querySelector('video').style.marginTop = '-100px'; window.dispatchEvent(new Event('scroll')); });
    const placement = await page.locator('.root').evaluate(root => ({ top: root.getBoundingClientRect().top, videoTop: document.querySelector('video').getBoundingClientRect().top, font: getComputedStyle(root.querySelector('.caption')).fontFamily }));
    assert.equal(placement.top, placement.videoTop, 'partially scrolled video must not move captions outside its block');
    assert.ok(placement.top < 0);
    assert.match(placement.font, /sans-serif/);
    await page.evaluate(() => { document.querySelector('video').style.marginTop = ''; window.dispatchEvent(new Event('scroll')); });
    await picker.setInputFiles({ name: 'replace.vtt', mimeType: 'text/vtt', buffer: Buffer.from('WEBVTT\n\n00:00.000 --> 00:10.000\nReplacement only\n') });
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => document.querySelector('video').dispatchEvent(new Event('timeupdate')));
    assert.equal(await page.getByRole('button', { name: 'Another', exact: true }).count(), 0);
    assert.equal(await page.locator('.bar').isVisible(), false);
    await page.keyboard.press('Alt+Shift+O');
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Import', exact: true }).isVisible(), false);
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => document.querySelector('video').remove());
    await page.getByRole('button', { name: 'Import', exact: true }).waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
