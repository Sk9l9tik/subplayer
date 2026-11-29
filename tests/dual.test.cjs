const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');
async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox' ? firefox.launch({ headless: true }) : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}
async function inject(page, language = 'ru') {
  await page.evaluate(language => {
    window.requests = [];
    window.browser = { storage: {
      local: { get: async () => ({ subtitleAppearance: { secondaryLanguage: language } }) },
      onChanged: { addListener(fn) { window.storageChanged = fn; } }
    }, runtime: {
      onMessage: { addListener(fn) { window.extensionMessage = fn; } },
      sendMessage: async request => { window.requests.push(request); return { ok: false, error: 'Offline fixture' }; }
    } };
    const video = document.querySelector('video'); video.pause = () => { window.paused = true; };
  }, language);
  for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
}
async function language(page, value) {
  await page.evaluate(value => window.storageChanged({ subtitleAppearance: { newValue: { secondaryLanguage: value } } }, 'local'), value);
}

test('dual native tracks update independently, keep language context, and restore secondary ownership', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<video style="width:800px;height:450px"></video>');
    await page.evaluate(() => {
      const make = (language, text, mode) => { const track = new EventTarget(); const cue = { text }; return Object.assign(track, { kind: 'subtitles', language, mode, cues: [cue], activeCues: [cue] }); };
      window.en = make('en', 'Primary sentence', 'showing');
      window.ru = make('ru', 'Вторая строка', 'disabled');
      window.es = make('es', 'Otra frase', 'disabled');
      window.trackList = Object.assign(new EventTarget(), { 0: en, 1: ru, 2: es, length: 3 });
      Object.defineProperty(document.querySelector('video'), 'textTracks', { value: trackList });
    });
    await inject(page);
    await page.getByRole('button', { name: 'Вторая', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => ru.mode), 'hidden');
    await page.getByRole('button', { name: 'Вторая', exact: true }).click();
    assert.equal(await page.evaluate(() => window.paused), true);
    assert.equal(await page.evaluate(() => window.requests.find(r => r.action === 'lookup').sentence), 'Вторая строка');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { ru.activeCues = []; ru.dispatchEvent(new Event('cuechange')); });
    assert.equal(await page.getByRole('button', { name: 'Вторая', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Primary', exact: true }).count(), 1);
    await language(page, 'es');
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => ru.mode), 'disabled');
    await page.evaluate(() => { en.activeCues = []; en.dispatchEvent(new Event('cuechange')); });
    assert.equal(await page.locator('.caption').isVisible(), false, 'primary cue gaps must not leak secondary text');
    await page.evaluate(() => { en.activeCues = en.cues; en.dispatchEvent(new Event('cuechange')); });
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    await language(page, 'off');
    assert.equal(await page.getByRole('button', { name: 'Otra', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => es.mode), 'disabled');
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.evaluate(() => en.mode), 'showing');
  } finally { await browser.close(); }
});

test('supported bilingual DOM captions stay separate, update and yield to imported subtitles', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="screen-player"><video style="width:800px;height:450px"></video><div class="player-subs"><div class="sub-line sub-en">English caption</div><div class="sub-line sub-ru">Русские субтитры</div></div></section>');
    await inject(page, 'off');
    await page.getByRole('button', { name: 'English', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Русские', exact: true }).count(), 0);
    await language(page, 'ru');
    await page.getByRole('button', { name: 'Русские', exact: true }).waitFor();
    await page.evaluate(() => { document.querySelector('.sub-ru').textContent = 'Новая строка'; });
    await page.getByRole('button', { name: 'Новая', exact: true }).waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'manual.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nImported only\n') });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Новая', exact: true }).count(), 0);
    await page.keyboard.press('Alt+Shift+O');
    await page.getByRole('button', { name: 'Use site captions', exact: true }).click();
    await page.getByRole('button', { name: 'Новая', exact: true }).waitFor();
    await language(page, 'ja');
    assert.equal(await page.getByRole('button', { name: 'Новая', exact: true }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'English', exact: true }).count(), 1);
  } finally { await browser.close(); }
});
