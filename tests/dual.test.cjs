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
  for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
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

test('dual selection uses track identity even when two tracks share a language', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<video style="width:800px;height:450px"></video>');
    await page.evaluate(() => {
      const make = (label, language, text, mode = 'disabled') => Object.assign(new EventTarget(), {
        kind: 'subtitles', label, language, mode, cues: [{ text }], activeCues: [{ text }]
      });
      window.en = make('English', 'en', 'Primary English', 'showing');
      window.ru = make('Russian', 'ru', 'Standard Russian');
      window.sdh = make('Russian SDH', 'ru', 'Accessible Russian');
      window.trackList = Object.assign(new EventTarget(), { 0: en, 1: ru, 2: sdh, length: 3 });
      Object.defineProperty(document.querySelector('video'), 'textTracks', { value: trackList });
    });
    await inject(page, 'off');
    const available = () => page.evaluate(async () => (await window.extensionMessage({ action: 'subtitleTracks' })).tracks);
    const initial = await available();
    assert.deepEqual(initial.map(track => track.label), ['Russian', 'Russian SDH']);
    assert.notEqual(initial[0].value, initial[1].value);
    await language(page, initial[1].value);
    await page.getByRole('button', { name: 'Accessible', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Standard', exact: true }).count(), 0);
    await page.evaluate(() => { sdh.mode = 'showing'; trackList.dispatchEvent(new Event('change')); });
    assert.deepEqual((await available()).map(track => track.label), ['English', 'Russian']);
    assert.equal(await page.locator('.caption-row').count(), 1, 'a selected secondary track must not duplicate the new primary');
    await language(page, initial[0].value);
    await page.getByRole('button', { name: 'Standard', exact: true }).waitFor();
    await page.evaluate(() => { trackList[1] = sdh; trackList.length = 2; trackList.dispatchEvent(new Event('removetrack')); });
    assert.deepEqual((await available()).map(track => track.label), ['English']);
    assert.equal(await page.locator('.caption-row').count(), 1);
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


test('automatic dual DOM subtitles group site language rows and follow visibility changes', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<style>.site-transparent{opacity:0}</style><section class="screen-player"><video style="width:800px;height:450px"></video><div class="player-subs"><div class="sub-line sub-en">English first.</div><div class="sub-line sub-en">English second.</div><div class="sub-line sub-fr"></div><div class="sub-line sub-de site-transparent">Invisible German</div><div class="sub-line sub-ru" style="display:none">Русская первая.</div><div class="sub-line sub-ru" style="display:none">Русская вторая.</div><div class="sub-line" lang="es">Otra frase.</div></div></section><section class="screen-player"><video></video><div class="player-subs"><div class="sub-line sub-ru">Unrelated player</div></div></section>');
    await page.locator('video').last().evaluate(el => el.remove());
    await inject(page, 'auto');
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    assert.equal(await page.locator('.caption-row').count(), 2);
    assert.equal(await page.locator('.caption-row').first().textContent(), 'English first.\nEnglish second.');
    assert.equal(await page.getByRole('button', { name: 'Русская', exact: true }).count(), 0);
    await page.locator('.sub-de').evaluate(row => row.classList.remove('site-transparent'));
    await page.getByRole('button', { name: 'Invisible', exact: true }).waitFor();
    await page.locator('.sub-de').evaluate(row => row.classList.add('site-transparent'));
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    await page.locator('.sub-ru').evaluateAll(rows => rows.forEach(row => { row.style.display = ''; }));
    await page.getByRole('button', { name: 'первая', exact: true }).waitFor();
    assert.equal(await page.locator('.caption-row').nth(1).textContent(), 'Русская первая.\nРусская вторая.');
    assert.equal(await page.getByRole('button', { name: 'Otra', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'первая', exact: true }).click();
    assert.equal(await page.evaluate(() => window.paused), true);
    assert.equal(await page.evaluate(() => window.requests.find(r => r.action === 'lookup').sentence), 'Русская первая.');
    await page.keyboard.press('Escape');
    await page.locator('.sub-ru').evaluateAll(rows => rows.forEach(row => { row.hidden = true; }));
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    await language(page, 'off');
    assert.equal(await page.locator('.caption-row').count(), 1);
    await language(page, 'auto');
    await page.getByRole('button', { name: 'Otra', exact: true }).waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'manual.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nImported only\n') });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.equal(await page.locator('.caption-row').count(), 1);
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.locator('.player-subs').first().evaluate(el => el.style.getPropertyValue('clip-path')), '');
  } finally { await browser.close(); }
});


test('automatic suppression preserves site opacity changes on the caption and ancestors', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<style>.dim { opacity: .4 } .dim-parent .player-subs { opacity: .6 }</style><section class="screen-player"><video></video><div class="player-subs" style="clip-path:circle(40% at 50% 50%) !important;opacity:.8"><div class="sub-line sub-en">English</div><div class="sub-line sub-ru">Русский</div></div></section>');
    await inject(page, 'auto');
    const subs = page.locator('.player-subs');
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor();
    assert.equal(await subs.evaluate(el => getComputedStyle(el).opacity), '0.8');
    await subs.evaluate(el => { el.style.opacity = '0'; });
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.caption-row').count(), 1);
    await subs.evaluate(el => { el.style.opacity = '.5'; });
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor();
    assert.equal(await subs.evaluate(el => getComputedStyle(el).opacity), '0.5');
    await subs.evaluate(el => { el.classList.add('dim'); });
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor();
    assert.equal(await subs.evaluate(el => getComputedStyle(el).opacity), '0.5');
    await subs.evaluate(el => { el.style.removeProperty('opacity'); el.parentElement.classList.add('dim-parent'); });
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor();
    assert.equal(await subs.evaluate(el => getComputedStyle(el).opacity), '0.6');
    assert.equal(await subs.evaluate(el => el.style.getPropertyPriority('clip-path')), 'important');
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await subs.evaluate(el => el.style.getPropertyValue('clip-path')), 'circle(40% at 50% 50%)');
    assert.equal(await subs.evaluate(el => el.style.getPropertyPriority('clip-path')), 'important');
  } finally { await browser.close(); }
});

test('automatic site rows can accompany a native English primary without enabling extra tracks', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="screen-player"><video style="width:800px;height:450px"></video><div class="player-subs"><div class="sub-line sub-ru">Русский контекст</div></div></section>');
    await page.evaluate(() => {
      window.en = Object.assign(new EventTarget(), { kind: 'subtitles', language: 'en', mode: 'showing', cues: [{ text: 'Native primary' }], activeCues: [{ text: 'Native primary' }] });
      window.ru = Object.assign(new EventTarget(), { kind: 'subtitles', language: 'ru', mode: 'disabled', cues: [{ text: 'Native Russian' }], activeCues: [{ text: 'Native Russian' }] });
      window.trackList = Object.assign(new EventTarget(), { 0: en, 1: ru, length: 2 });
      Object.defineProperty(document.querySelector('video'), 'textTracks', { value: trackList });
    });
    await inject(page, 'auto');
    await page.getByRole('button', { name: 'Native', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Русский', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => ru.mode), 'disabled');
    await page.evaluate(() => { ru.mode = 'showing'; trackList.dispatchEvent(new Event('change')); });
    await page.getByRole('button', { name: 'Russian', exact: true }).waitFor();
    assert.equal(await page.locator('.caption-row').count(), 1, 'automatic secondary must not duplicate a newly selected non-English primary');
  } finally { await browser.close(); }
});
