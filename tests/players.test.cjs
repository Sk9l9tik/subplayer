const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}
async function inject(page) {
  await page.evaluate(() => {
    window.browser = { runtime: {
      onMessage: { addListener(fn) { window.extensionMessage = fn; } },
      async sendMessage() { return { ok: false, error: 'Offline fixture' }; }
    } };
  });
  for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
}

test('YouTube CC-off acquisition, duplicate suppression, native gaps and restoration', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent('<div class="html5-video-player"><video style="width:800px;height:450px"></video><button class="ytp-subtitles-button" aria-pressed="false">CC</button><div class="ytp-caption-window-container"></div></div>');
    await page.evaluate(() => {
      document.querySelector('.ytp-subtitles-button').onclick = event => {
        const button = event.currentTarget;
        const on = button.getAttribute('aria-pressed') !== 'true';
        button.setAttribute('aria-pressed', String(on));
        document.querySelector('.ytp-caption-window-container').innerHTML = on ? '<span class="ytp-caption-segment">DOM fallback</span>' : '';
      };
      window.trackList = new EventTarget(); trackList.length = 0;
      Object.defineProperty(document.querySelector('video'), 'textTracks', { value: trackList });
    });
    await inject(page);
    await page.getByRole('button', { name: 'DOM', exact: true }).waitFor();
    assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.bar').isVisible(), false, 'no persistent playback toolbar');
    assert.equal(await page.locator('.ytp-caption-window-container').evaluate(node => getComputedStyle(node).opacity), '0');
    await page.evaluate(() => {
      window.track = new EventTarget();
      Object.assign(track, { kind: 'subtitles', language: 'en', mode: 'disabled', cues: [], activeCues: [] });
      trackList[0] = track; trackList.length = 1; trackList.dispatchEvent(new Event('addtrack'));
    });
    await page.waitForFunction(() => track.mode === 'hidden');
    await page.getByRole('button', { name: 'DOM', exact: true }).waitFor();
    await page.evaluate(() => {
      const cue = { text: '<b>Native</b> cue', getCueAsHTML() { const f = document.createDocumentFragment(); f.append('Native cue'); return f; } };
      track.cues = [cue]; track.activeCues = [cue]; track.dispatchEvent(new Event('cuechange'));
    });
    await page.getByRole('button', { name: 'Native', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: '<b>Native</b>', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Native', exact: true }).click();
    await page.getByRole('dialog', { name: 'Dictionary' }).waitFor();
    await page.evaluate(() => { track.activeCues = []; track.dispatchEvent(new Event('cuechange')); });
    assert.equal(await page.locator('.caption').isVisible(), false, 'native cue gaps do not leak DOM fallback');
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    assert.equal(await page.locator('[name=sentence]').inputValue(), 'Native cue');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.evaluate(() => track.mode), 'disabled');
    assert.equal(await page.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.ytp-caption-window-container').evaluate(node => node.style.opacity), '');
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    await page.waitForFunction(() => track.mode === 'hidden');
    await page.evaluate(() => {
      trackList.length = 0; delete trackList[0]; trackList.dispatchEvent(new Event('removetrack'));
    });
    await page.getByRole('button', { name: 'DOM', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => track.mode), 'disabled', 'removed tracks release ownership');
  } finally { await browser.close(); }
});

test('inoriginal English DOM captions, late updates, imports, moved videos and cleanup', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<section class="screen-player"><video class="player-video" style="width:800px;height:400px"></video><div class="player-subs"><div class="sub-line sub-en"><span class="sub-word">I</span> <span class="sub-word">have</span> done nothing!</div><div class="sub-line sub-ru">Перевод</div></div></section><section class="screen-player" id="destination"><div class="player-subs"><div class="sub-line sub-en">Moved player</div></div></section>');
    await inject(page);
    await page.getByRole('button', { name: 'nothing!', exact: true }).waitFor();
    assert.equal(await page.locator('.caption').textContent(), 'I have done nothing!');
    assert.equal(await page.getByRole('button', { name: 'Перевод', exact: true }).count(), 0);
    assert.equal(await page.locator('.player-subs').first().evaluate(node => getComputedStyle(node).opacity), '0');
    await page.evaluate(() => { document.querySelector('.sub-en').textContent = 'Updated caption'; });
    await page.getByRole('button', { name: 'Updated', exact: true }).waitFor();
    await page.locator('input[type=file]').setInputFiles({ name: 'test.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nImported subtitle\n') });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    await page.evaluate(() => { document.querySelector('.sub-en').textContent = 'Latest caption'; });
    await page.keyboard.press('Alt+Shift+O');
    await page.getByRole('button', { name: 'Use site captions', exact: true }).click();
    await page.getByRole('button', { name: 'Latest', exact: true }).waitFor();
    await page.evaluate(() => document.querySelector('#destination').prepend(document.querySelector('video')));
    await page.getByRole('button', { name: 'Moved', exact: true }).waitFor();
    assert.equal(await page.locator('input[type=file]').count(), 1, 'moving video retains a single overlay');
    assert.equal(await page.locator('.player-subs').first().evaluate(node => node.style.opacity), '', 'old player presentation is restored');
    assert.equal(await page.locator('.player-subs').nth(1).evaluate(node => getComputedStyle(node).opacity), '0');
    await page.evaluate(() => { document.querySelector('#destination .player-subs').outerHTML = '<div class="player-subs"><div class="sub-line sub-en">Replacement caption</div></div>'; });
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.locator('#destination .player-subs').evaluate(node => node.style.opacity), '');
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => document.querySelector('video').remove());
    await page.locator('input[type=file]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#destination .player-subs').evaluate(node => node.style.opacity), '');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('unavailable English captions preserve original subtitles until an imported replacement exists', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="screen-player"><video style="width:640px;height:360px"></video><div class="player-subs"><div class="sub-line sub-ru">Перевод</div></div></section>');
    await inject(page);
    assert.equal(await page.locator('.player-subs').evaluate(node => node.style.opacity), '');
    assert.equal(await page.locator('.caption').isVisible(), false);
    await page.locator('input[type=file]').setInputFiles({ name: 'test.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nImported caption\n') });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.equal(await page.locator('.player-subs').evaluate(node => getComputedStyle(node).opacity), '0');
    await page.keyboard.press('Alt+Shift+O');
    await page.getByRole('button', { name: 'Use site captions', exact: true }).click();
    assert.equal(await page.locator('.player-subs').evaluate(node => node.style.opacity), '');
    assert.equal(await page.locator('.caption').isVisible(), false);
  } finally { await browser.close(); }
});

test('recognized generic players remain isolated and restore original caption styles', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const players = [['video-js', 'vjs-text-track-display'], ['jwplayer', 'jw-captions'], ['plyr', 'plyr__captions'], ['shaka-video-container', 'shaka-text-container'], ['dplayer', 'dplayer-subtitle']];
    await page.setContent(players.map(([player, caption], index) => `<section class="${player}"><video></video><div class="${caption}" style="opacity:0.8;pointer-events:auto">Caption ${index}</div></section>`).join(''));
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(() => {
      const texts = []; const sources = [];
      document.querySelectorAll('video').forEach((video, index) => {
        const source = SubplayerCaptions.attach(video, text => { texts[index] = text; });
        sources.push(source); source.setEnabled(true);
      });
      const hidden = [...document.querySelectorAll('section > div')].map(node => getComputedStyle(node).opacity);
      const acquired = texts.slice();
      sources.forEach(source => source.dispose());
      const restored = [...document.querySelectorAll('section > div')].map(node => node.getAttribute('style'));
      return { texts: acquired, hidden, restored };
    });
    assert.deepEqual(result.hidden, players.map(() => '0'));
    assert.ok(result.restored.every(style => style.includes('opacity: 0.8') && style.includes('pointer-events: auto')));
    assert.deepEqual(result.texts, players.map((_, index) => 'Caption ' + index));
  } finally { await browser.close(); }
});

test('native track switching reads only the selected language and preserves player changes', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<video></video>');
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(() => {
      const english = Object.assign(new EventTarget(), { kind: 'subtitles', language: 'en', mode: 'showing', cues: [{}], activeCues: [{ text: 'English cue' }] });
      const russian = Object.assign(new EventTarget(), { kind: 'subtitles', language: 'ru', mode: 'disabled', cues: [{}], activeCues: [{ text: 'Russian cue' }] });
      const list = Object.assign(new EventTarget(), { 0: english, 1: russian, length: 2 });
      const video = document.querySelector('video'); Object.defineProperty(video, 'textTracks', { value: list });
      let text; const source = SubplayerCaptions.attach(video, value => { text = value; }); source.setEnabled(true);
      const first = { text, modes: [english.mode, russian.mode] };
      english.mode = 'disabled'; russian.mode = 'showing'; list.dispatchEvent(new Event('change'));
      const switched = { text, modes: [english.mode, russian.mode] };
      source.dispose();
      return { first, switched, restored: [english.mode, russian.mode] };
    });
    assert.deepEqual(result.first, { text: 'English cue', modes: ['hidden', 'disabled'] });
    assert.deepEqual(result.switched, { text: 'Russian cue', modes: ['disabled', 'hidden'] });
    assert.deepEqual(result.restored, ['disabled', 'showing']);
  } finally { await browser.close(); }
});

test('real disabled WebVTT tracks load without browser-native caption rendering', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('https://caption-fixture.test/**', route => route.fulfill(route.request().url().endsWith('.vtt')
      ? { contentType: 'text/vtt', body: 'WEBVTT\n\n00:00.000 --> 00:10.000\nReal caption\n' }
      : { contentType: 'text/html', body: '<video style="width:640px;height:360px"><track kind="subtitles" srclang="en" src="/english.vtt"></video>' }));
    await page.goto('https://caption-fixture.test/');
    assert.equal(await page.evaluate(() => document.querySelector('video').textTracks[0].mode), 'disabled');
    await inject(page);
    await page.waitForFunction(() => document.querySelector('video').textTracks[0].cues?.length === 1);
    assert.equal(await page.evaluate(() => document.querySelector('video').textTracks[0].mode), 'hidden');
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.equal(await page.evaluate(() => document.querySelector('video').textTracks[0].mode), 'disabled');
  } finally { await browser.close(); }
});
