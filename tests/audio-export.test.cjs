const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');
const manifest = require('../extension/manifest.json');

async function fixture() {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
  await page.route('https://www.youtube.com/watch?v=fixture', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title><video style="width:640px;height:360px"></video>' }));
  await page.goto('https://www.youtube.com/watch?v=fixture');
  await page.evaluate(() => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 3 });
    video.pause = () => {}; video.play = () => Promise.resolve();
    window.requests = []; window.exportResolvers = [];
    window.browser = { storage: {
      local: { get: async () => ({}) }, onChanged: { addListener(fn) { window.settingsChanged = fn; } }
    }, runtime: { onMessage: { addListener() {} }, sendMessage(request) {
      window.requests.push(request);
      if (request.action === 'export') return new Promise(resolve => window.exportResolvers.push(resolve));
      return Promise.resolve({ ok: true, result: { translation: 'слово', sentenceTranslation: 'Предложение.' } });
    } } };
  });
  for (const path of manifest.content_scripts[0].js) await page.addScriptTag({ path: 'extension/' + path });
  await page.locator('input[type=file]').setInputFiles({ name: 'fixture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nSelected sentence.\n') });
  await page.getByRole('button', { name: 'Selected', exact: true }).click();
  return { browser, page };
}

test('quick export uses timestamped context without a form, guards repeats and surfaces duplicate refusal', async () => {
  const { browser, page } = await fixture();
  try {
    const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await card.getByText('слово', { exact: true }).waitFor();
    await card.press('Control+Shift+Enter');
    await page.waitForFunction(() => window.exportResolvers.length === 1);
    await card.press('Control+Shift+Enter');
    assert.equal(await page.getByRole('dialog', { name: 'Anki Export', exact: true }).count(), 0);
    const requests = await page.evaluate(() => window.requests.filter(request => request.action === 'export'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].word, 'Selected');
    assert.equal(requests[0].translation, 'слово');
    assert.equal(new URL(requests[0].url).searchParams.get('t'), '3s');
    assert.match(requests[0].source, /00:03/);
    await page.evaluate(() => window.exportResolvers[0]({ ok: false, error: 'Duplicate note already exists' }));
    await card.getByText('Duplicate note already exists', { exact: true }).waitFor();
    await card.press('Control+Shift+Enter');
    await page.waitForFunction(() => window.exportResolvers.length === 2);
    await page.evaluate(() => window.exportResolvers[1]({ ok: true }));
    await page.locator('.anki-notice', { hasText: 'Exported to Anki' }).waitFor();
    assert.equal(await card.getByRole('button', { name: 'Edit last Anki card', exact: true }).count(), 0);
  } finally { await browser.close(); }
});

test('matching notes can be updated, with source tags and a temporary undo outside the form', async () => {
  const { browser, page } = await fixture();
  try {
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      document.querySelector('video').insertAdjacentHTML('afterend', '<div id="owner"><div id="channel-name"><a>Test Creator</a></div></div>');
      window.settingsChanged({ enghelperSettings: { newValue: { ankiMode: 'dialog' } } }, 'local');
      window.browser.runtime.sendMessage = async message => {
        requests.push(message);
        if (message.action === 'checkAnki') return { ok: true, result: { notes: [{ noteId: 17, word: 'Selected', sentence: 'Old sentence.' }] } };
        if (message.action === 'export') return { ok: true, result: { updated: true, undoToken: 'test-token' } };
        return { ok: true, result: {} };
      };
    });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.locator('.anki-status', { hasText: 'In Anki · 1' }).waitFor();
    assert.equal(await page.locator('.hero .anki-status + .anki').textContent(), 'Update');
    await page.locator('.hero .anki').click();
    await page.locator('.picture-option input').uncheck();
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await page.locator('.anki-notice').getByRole('button', { name: 'Undo' }).click();
    const exported = await page.evaluate(() => requests.find(m => m.action === 'export'));
    assert.equal(exported.updateNoteId, 17);
    assert.deepEqual(exported.tags, ['Channel::Test_Creator', 'Video::Fixture']);
    assert.deepEqual(await page.evaluate(() => requests.at(-1)), { action: 'undoExport', id: 'test-token' });
  } finally { await browser.close(); }
});

test('Anki form sends only filled custom fields, independent of built-in text fields', async () => {
  const { browser, page } = await fixture();
  try {
    await page.evaluate(() => window.settingsChanged({ enghelperSettings: { newValue: { ankiCustomFields: ['My notes', 'Optional'] } } }, 'local'));
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.getByText('Additional fields', { exact: true }).click();
    await panel.getByLabel('My notes', { exact: true }).fill('first\n<second>');
    assert.equal(await panel.getByLabel('Optional', { exact: true }).inputValue(), '');
    await panel.getByLabel('Attach screenshot (if available)', { exact: true }).uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.exportResolvers.length === 1);
    const request = await page.evaluate(() => requests.find(message => message.action === 'export'));
    assert.equal(request.word, 'Selected');
    assert.deepEqual(request.customFields, [{ field: 'My notes', value: 'first\n<second>' }]);
  } finally { await browser.close(); }
});

test('normal form retains the clicked timecode and duplicate errors remain editable', async () => {
  const { browser, page } = await fixture();
  try {
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.exportResolvers.length === 1);
    const request = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    assert.equal(new URL(request.url).searchParams.get('t'), '3s');
    assert.match(request.source, /00:03/);
    await page.evaluate(() => window.exportResolvers[0]({ ok: false, error: 'Duplicate note already exists' }));
    await panel.getByText('Duplicate note already exists', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Export', exact: true }).isEnabled(), true);
    await panel.locator('[name=word]').fill('Another');
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.exportResolvers.length === 2);
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export')[1].word), 'Another');
  } finally { await browser.close(); }
});

async function mockFrame(page) {
  await page.evaluate(() => {
    const video = document.querySelector('video');
    window.seeks = []; window.captures = [];
    Object.defineProperties(video, {
      currentTime: { get: () => 3, set: value => window.seeks.push(value) },
      readyState: { value: 2 }, duration: { value: 10 }, videoWidth: { value: 640 }, videoHeight: { value: 360 }
    });
    window.MediaRecorder = undefined;
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(source, ...args) {
      if (!(source instanceof HTMLVideoElement)) return drawImage.call(this, source, ...args);
      window.captures.push(source.currentTime);
      this.fillStyle = '#333'; this.fillRect(0, 0, this.canvas.width, this.canvas.height);
    };
  });
}

test('quick export respects full video framing', async () => {
  const { browser, page } = await fixture();
  try {
    await mockFrame(page);
    await page.evaluate(() => window.settingsChanged({ screenshotMode: { newValue: 'full' } }, 'local'));
    await page.getByRole('dialog', { name: 'Dictionary' }).press('Control+Shift+Enter');
    await page.waitForFunction(() => window.exportResolvers.length === 1);
    const dimensions = await page.evaluate(async () => {
      const image = new Image();
      image.src = 'data:image/jpeg;base64,' + window.requests.find(request => request.action === 'export').picture;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.deepEqual(dimensions, [640, 360]);
  } finally { await browser.close(); }
});

test('Preview uses one paused frame, follows edits and settings, and matches the exported JPEG', async () => {
  const { browser, page } = await fixture();
  try {
    await mockFrame(page);
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.getByText('Preview', { exact: true }).click();
    const image = panel.locator('img');
    await image.waitFor();
    const crop = await image.getAttribute('src');
    assert.ok(await image.evaluate(node => node.naturalHeight > 0 && node.naturalHeight < 360));
    await panel.locator('[name=word]').fill('sentence');
    const edited = await image.getAttribute('src');
    assert.notEqual(edited, crop);
    await panel.locator('[name=sentence]').fill('A different sentence.');
    assert.notEqual(await image.getAttribute('src'), edited);
    await page.evaluate(() => window.settingsChanged({ screenshotMode: { newValue: 'full' } }, 'local'));
    const full = await image.evaluate(async node => {
      await node.decode();
      const canvas = document.createElement('canvas'); canvas.width = node.naturalWidth; canvas.height = node.naturalHeight;
      const ctx = canvas.getContext('2d'); ctx.drawImage(node, 0, 0);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let yellow = 0, white = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 210 && pixels[i + 1] > 190 && pixels[i + 2] < 120) yellow++;
        if (pixels[i] > 180 && pixels[i + 1] > 180 && pixels[i + 2] > 180) white++;
      }
      return { width: canvas.width, height: canvas.height, yellow, white, src: node.src };
    });
    assert.deepEqual([full.width, full.height], [640, 360]);
    assert.ok(full.yellow > 150 && full.white > 100, 'bright underline and text survive JPEG compression');
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.exportResolvers.length === 1);
    const request = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    assert.equal('data:image/jpeg;base64,' + request.picture, full.src);
    assert.equal(new URL(request.url).searchParams.get('t'), '3s');
    assert.deepEqual(await page.evaluate(() => [window.captures, window.seeks]), [[3], []]);
  } finally { await browser.close(); }
});
