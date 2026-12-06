const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

const executablePath = process.env.SUBPLAYER_CHROMIUM;

test('manual subtitle switch appears for ambiguous native tracks and cycles selected caption', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<video style="width:600px;height:300px"></video>');
    await page.evaluate(() => {
      window.browser = { runtime: { onMessage: { addListener(fn) { window.extensionMessage = fn; } } } };
      const tracks = ['English', 'Russian'].map((label, index) => Object.assign(new EventTarget(), {
        kind: 'subtitles', label, language: index ? 'ru' : 'en', mode: 'disabled', cues: [{}], activeCues: [{ text: label + ' caption' }]
      }));
      const list = Object.assign(new EventTarget(), { 0: tracks[0], 1: tracks[1], length: 2 });
      Object.defineProperty(document.querySelector('video'), 'textTracks', { value: list });
    });
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    await page.addScriptTag({ path: 'extension/appearance.js' });
    await page.addScriptTag({ path: 'extension/content.js' });
    await page.keyboard.press('Alt+Shift+O');
    const switchButton = page.getByRole('button', { name: 'Switch subtitle track (English)', exact: true });
    await switchButton.waitFor();
    await switchButton.click();
    await page.getByRole('button', { name: 'Switch subtitle track (Russian)', exact: true }).waitFor();
    assert.equal(await page.locator('.caption').textContent(), 'Russian caption');
  } finally { await browser.close(); }
});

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
test('initial audio selection targets the clicked sentence and leaves media context on the timeline', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<video style="width:600px;height:300px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      let currentTime = 3;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 12 });
      video.pause = () => {};
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => request.action === 'lookup' ? { ok: true, result: {} } : { ok: true } } };
    });
    for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'sentences.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:10,000\nFirst sentence. Second sentence.\n') });
    await page.getByRole('button', { name: 'Second', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Second', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.waitFor();
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Second sentence.');
    assert.ok(Number(await panel.getByLabel('Audio start').inputValue()) > 2, 'clicked later sentence starts after the earlier sentence');
    const cueText = 'First sentence. Second sentence.';
    const wordTime = 2 + (cueText.indexOf('Second') + 'Second'.length / 2) / cueText.length * 8;
    assert.equal(Number(await panel.getByLabel('Audio end').inputValue()), wordTime + 2.5);
    const timeline = await panel.locator('.audio-range input').first().evaluate(input => ({ min: Number(input.min), max: Number(input.max), start: Number(input.value), end: Number(input.parentElement.querySelector('.audio-range-end').value) }));
    assert.equal(timeline.min, 4);
    assert.equal(timeline.max, wordTime + 4.5);
    assert.equal((timeline.start + timeline.end) / 2, (timeline.min + timeline.max) / 2, 'selected sentence is centered in the visible media context');
    assert.ok(timeline.start > timeline.min && timeline.end < timeline.max, 'selected sentence is a subinterval within available media context');

    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'single.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:04,000\nOne known sentence.\n') });
    await page.getByRole('button', { name: 'One', exact: true }).waitFor();
    await page.getByRole('button', { name: 'One', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const singlePanel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await singlePanel.waitFor();
    assert.equal(await singlePanel.locator('[name=sentence]').inputValue(), 'One known sentence.');
    assert.equal(Number(await singlePanel.getByLabel('Audio start').inputValue()), 2);
    assert.equal(Number(await singlePanel.getByLabel('Audio end').inputValue()), 4);
    const singleTimeline = await singlePanel.getByLabel('Audio start').evaluate(input => ({ min: Number(input.min), max: Number(input.max) }));
    assert.deepEqual(singleTimeline, { min: 0, max: 6 }, 'a lone known sentence keeps surrounding context without filling the track');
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
      window.exportResponses = [{ reject: 'Connection lost' }, { ok: false, error: 'Export denied' }, { ok: true, result: { exported: true } }];
      window.pauseCalls = 0;
      document.querySelector('video').pause = () => { window.pauseCalls++; };
      window.browser = { runtime: {
        onMessage: { addListener(fn) { window.extensionMessage = fn; } },
        async sendMessage(request) {
          window.requests.push(request);
          if (request.action === 'lookupPreview') return { ok: true, result: { definition: 'A test definition', translation: 'перевод', ipa: '/test/', level: 'B1' } };
          if (request.action === 'lookup') return { ok: true, result: { word: request.word, definition: 'A test definition', translation: 'перевод', sentenceTranslation: 'Предложение', ipa: '/test/', level: 'B1' } };
          const response = window.exportResponses.shift();
          if (response.reject) throw new Error(response.reject);
          return response;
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
    await page.waitForFunction(() => window.requests.some(request => request.action === 'lookup'));
    assert.deepEqual(await page.evaluate(() => window.requests.map(request => request.action)), ['lookupPreview', 'lookup']);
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
    await page.locator('summary').click();
    await page.locator('[name=definition]').fill('edited definition');
    await page.locator('[name=tags]').fill('video, mine');
    const exportDialog = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await exportDialog.locator('input[type=checkbox]').uncheck();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(r => r.action === 'export'));
    await exportDialog.getByRole('status').filter({ hasText: 'Connection lost' }).waitFor();
    assert.equal(await exportDialog.isVisible(), true, 'rejected exports leave the dialog open');
    const exported = await page.evaluate(() => window.requests.find(r => r.action === 'export'));
    assert.equal(exported.definition, 'edited definition');
    assert.equal(exported.sentence, 'Hello world');
    assert.deepEqual(exported.tags, ['video', 'mine']);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await exportDialog.getByRole('status').filter({ hasText: 'Export denied' }).waitFor();
    assert.equal(await exportDialog.isVisible(), true, 'error responses leave the dialog open');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await exportDialog.waitFor({ state: 'detached' });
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
