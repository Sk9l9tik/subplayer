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
  for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
}

test('imported subtitles and offset restore per video across navigation and reload', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('https://www.youtube.com/**', route => route.fulfill({ contentType: 'text/html', body: '<div class="html5-video-player"><video style="width:640px;height:360px"></video></div>' }));
    await page.addInitScript(() => {
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: false }) }, storage: {
        local: { get: async key => { const data = JSON.parse(sessionStorage.saved || '{}'); return typeof key === 'string' ? { [key]: data[key] } : data; },
          set: async value => { sessionStorage.saved = JSON.stringify({ ...JSON.parse(sessionStorage.saved || '{}'), ...value }); } },
        onChanged: { addListener() {} }
      } };
    });
    await page.goto('https://www.youtube.com/watch?v=first');
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'one.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nFirst imported\n') });
    await page.getByRole('button', { name: 'First', exact: true }).waitFor();
    await page.keyboard.press('Alt+Shift+O');
    await page.locator('.delay-control input').fill('1.5');
    await page.locator('.delay-control input').dispatchEvent('change');
    await page.waitForFunction(() => Object.values(JSON.parse(sessionStorage.saved).subtitleMedia || {}).some(record => record.offset === 1.5));
    await page.evaluate(() => { history.pushState({}, '', '/watch?v=second'); window.dispatchEvent(new Event('yt-navigate-finish')); });
    assert.equal(await page.evaluate(() => document.querySelector('video').__subplayerState.imported), false);
    await page.locator('input[type=file]').setInputFiles({ name: 'two.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nSecond imported\n') });
    await page.getByRole('button', { name: 'Second', exact: true }).waitFor();
    await page.evaluate(() => { history.pushState({}, '', '/watch?v=first'); window.dispatchEvent(new Event('yt-navigate-finish')); });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.offset === 1.5);
    assert.equal(await page.evaluate(() => document.querySelector('video').__subplayerState.cues[0].text), 'First imported');
    await page.reload();
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState?.offset === 1.5);
    assert.equal(await page.evaluate(() => document.querySelector('video').__subplayerState.cues[0].text), 'First imported');
  } finally { await browser.close(); }
});

test('private browsing does not persist imported subtitles', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<video style="width:640px;height:360px"></video>' }));
    await page.goto('https://example.com/private');
    await page.evaluate(() => {
      window.writes = [];
      window.browser = { extension: { inIncognitoContext: true }, runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: false }) }, storage: {
        local: { get: async () => ({}), set: async value => writes.push(value) }, onChanged: { addListener() {} }
      } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'private.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nPrivate subtitle\n') });
    await page.getByRole('button', { name: 'Private', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => writes.some(value => 'subtitleMedia' in value)), false);
  } finally { await browser.close(); }
});

test('local file pages persist imported subtitles', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(require('node:url').pathToFileURL(require('node:path').resolve('extension/guide.html')).href);
    await page.evaluate(() => {
      document.body.innerHTML = '<video style="width:640px;height:360px"></video>';
      window.saved = {};
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: false }) }, storage: {
        local: { get: async key => typeof key === 'string' ? { [key]: saved[key] } : saved,
          set: async value => Object.assign(saved, value) }, onChanged: { addListener() {} }
      } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'local.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nLocal subtitle\n') });
    await page.waitForFunction(() => Object.values(saved.subtitleMedia || {}).some(record => record.text.includes('Local subtitle')));
  } finally { await browser.close(); }
});

test('caption cue changes remain visible and identical updates do not replace the row', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="screen-player"><video style="width:640px;height:360px"></video><div class="player-subs"><div class="sub-line sub-en">First line</div></div></div>');
    await inject(page);
    await page.getByRole('button', { name: 'First', exact: true }).waitFor();
    const observed = await page.evaluate(async () => {
      const caption = document.querySelector('video').__subplayerState.caption;
      const old = caption.firstElementChild;
      const changes = [];
      const observer = new MutationObserver(() => changes.push(caption.classList.contains('hidden')));
      observer.observe(caption, { attributes: true, attributeFilter: ['class'] });
      document.querySelector('video').dispatchEvent(new Event('timeupdate'));
      const same = caption.firstElementChild === old;
      document.querySelector('.sub-en').textContent = 'Next line';
      await new Promise(resolve => setTimeout(resolve, 50));
      observer.disconnect();
      return { same, changes, text: caption.textContent, hidden: caption.classList.contains('hidden') };
    });
    assert.equal(observed.same, true);
    assert.ok(observed.changes.every(hidden => !hidden));
    assert.equal(observed.text, 'Next line');
    assert.equal(observed.hidden, false);
  } finally { await browser.close(); }
});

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
    assert.deepEqual(await page.locator('.ytp-caption-window-container').evaluate(node => [getComputedStyle(node).clipPath, getComputedStyle(node).pointerEvents, node.style.opacity]), ['inset(100%)', 'none', '']);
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
    assert.deepEqual(await page.locator('.ytp-caption-window-container').evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', '']);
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
    await page.getByRole('button', { name: 'nothing', exact: true }).waitFor();
    assert.equal(await page.locator('.caption').textContent(), 'I have done nothing!');
    assert.equal(await page.getByRole('button', { name: 'Перевод', exact: true }).count(), 0);
    assert.deepEqual(await page.locator('.player-subs').first().evaluate(node => [getComputedStyle(node).clipPath, getComputedStyle(node).pointerEvents, getComputedStyle(node).opacity]), ['inset(100%)', 'none', '1']);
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
    assert.deepEqual(await page.locator('.player-subs').first().evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', ''], 'old player presentation is restored');
    assert.deepEqual(await page.locator('.player-subs').nth(1).evaluate(node => [getComputedStyle(node).clipPath, getComputedStyle(node).pointerEvents, getComputedStyle(node).opacity]), ['inset(100%)', 'none', '1']);
    await page.evaluate(() => { document.querySelector('#destination .player-subs').outerHTML = '<div class="player-subs"><div class="sub-line sub-en">Replacement caption</div></div>'; });
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    assert.deepEqual(await page.locator('#destination .player-subs').evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', '']);
    await page.evaluate(() => window.extensionMessage({ action: 'toggle' }));
    await page.getByRole('button', { name: 'Replacement', exact: true }).waitFor();
    await page.evaluate(() => document.querySelector('video').remove());
    await page.locator('input[type=file]').waitFor({ state: 'detached' });
    assert.deepEqual(await page.locator('#destination .player-subs').evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', '']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('unavailable English captions preserve original subtitles until an imported replacement exists', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="screen-player"><video style="width:640px;height:360px"></video><div class="player-subs"><div class="sub-line sub-ru">Перевод</div></div></section>');
    await inject(page);
    assert.deepEqual(await page.locator('.player-subs').evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', '']);
    assert.equal(await page.locator('.caption').isVisible(), false);
    await page.locator('input[type=file]').setInputFiles({ name: 'test.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nImported caption\n') });
    await page.getByRole('button', { name: 'Imported', exact: true }).waitFor();
    assert.deepEqual(await page.locator('.player-subs').evaluate(node => [getComputedStyle(node).clipPath, getComputedStyle(node).pointerEvents, getComputedStyle(node).opacity]), ['inset(100%)', 'none', '1']);
    await page.keyboard.press('Alt+Shift+O');
    await page.getByRole('button', { name: 'Use site captions', exact: true }).click();
    assert.deepEqual(await page.locator('.player-subs').evaluate(node => [node.style.getPropertyValue('clip-path'), node.style.getPropertyPriority('clip-path'), node.style.getPropertyValue('pointer-events'), node.style.getPropertyPriority('pointer-events'), node.style.opacity]), ['', '', '', '', '']);
    assert.equal(await page.locator('.caption').isVisible(), false);
  } finally { await browser.close(); }
});

test('recognized generic players remain isolated and restore original caption styles', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const players = [['video-js', 'vjs-text-track-display'], ['jwplayer', 'jw-captions'], ['plyr', 'plyr__captions'], ['shaka-video-container', 'shaka-text-container'], ['dplayer', 'dplayer-subtitle']];
    await page.setContent(players.map(([player, caption], index) => `<section class="${player}"><video></video><div class="${caption}" style="opacity:0.8;clip-path:circle(40%) !important;pointer-events:auto !important">Caption ${index}</div></section>`).join(''));
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(() => {
      const texts = []; const sources = [];
      document.querySelectorAll('video').forEach((video, index) => {
        const source = SubplayerCaptions.attach(video, text => { texts[index] = text; });
        sources.push(source); source.setEnabled(true);
      });
      const nodes = [...document.querySelectorAll('section > div')];
      const hidden = nodes.map(node => ({ clipPath: getComputedStyle(node).clipPath, pointer: getComputedStyle(node).pointerEvents, opacity: getComputedStyle(node).opacity }));
      const acquired = texts.slice();
      nodes[0].style.cssText = 'opacity: 0.6; clip-path: ellipse(20% 30%) !important; pointer-events: auto !important';
      sources.forEach(source => source.refresh());
      const rewritten = nodes[0].getAttribute('style');
      sources.forEach(source => source.dispose());
      const restored = nodes.map(node => ({ clipPath: node.style.getPropertyValue('clip-path'), clipPriority: node.style.getPropertyPriority('clip-path'), pointer: node.style.getPropertyValue('pointer-events'), pointerPriority: node.style.getPropertyPriority('pointer-events') }));
      return { texts: acquired, hidden, rewritten, restored };
    });
    assert.deepEqual(result.hidden, players.map(() => ({ clipPath: 'inset(100%)', pointer: 'none', opacity: '0.8' })));
    assert.ok(result.rewritten.includes('inset(100%)') && result.rewritten.includes('pointer-events: none'));
    assert.deepEqual(result.restored[0], { clipPath: 'ellipse(20% 30%)', clipPriority: 'important', pointer: 'auto', pointerPriority: 'important' });
    assert.ok(result.restored.slice(1).every(style => style.clipPath === 'circle(40%)' && style.clipPriority === 'important' && style.pointer === 'auto' && style.pointerPriority === 'important'));
    assert.deepEqual(result.texts, players.map((_, index) => 'Caption ' + index));
  } finally { await browser.close(); }
});

test('PlayerJS subtitles are detected, replaced and restored on cleanup', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<pjsdiv id="pjsdiv"><video></video><pjsdiv id="pjsdiv_subtitle"><span><i>A species<br>much like our own.</i></span></pjsdiv></pjsdiv>');
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(async () => {
      let text = '';
      const source = SubplayerCaptions.attach(document.querySelector('video'), value => { text = value; });
      source.setEnabled(true);
      await new Promise(resolve => setTimeout(resolve, 0));
      const subtitle = document.querySelector('#pjsdiv_subtitle');
      const hidden = [getComputedStyle(subtitle).clipPath, getComputedStyle(subtitle).pointerEvents];
      const captured = text;
      source.dispose();
      return { text: captured, hidden, restored: [subtitle.style.getPropertyValue('clip-path'), subtitle.style.getPropertyValue('pointer-events')] };
    });
    assert.equal(result.text, 'A species\nmuch like our own.');
    assert.deepEqual(result.hidden, ['inset(100%)', 'none']);
    assert.deepEqual(result.restored, ['', '']);
  } finally { await browser.close(); }
});


test('site-selected subtitle labels override fallback tracks and update when active option changes', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="video-js"><video></video><ul><li aria-selected="false">English</li><li class="active_2WE" aria-selected="true">Russian</li></ul></section>');
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(async () => {
      const english = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'English', language: 'en', mode: 'disabled', cues: [{}], activeCues: [{ text: 'English cue' }] });
      const russian = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'Russian', language: 'ru', mode: 'disabled', cues: [{}], activeCues: [{ text: 'Russian cue' }] });
      const englishCc = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'English CC', language: 'en', mode: 'disabled', cues: [{}], activeCues: [{ text: 'English CC cue' }] });
      const list = Object.assign(new EventTarget(), { 0: english, 1: russian, 2: englishCc, length: 3 });
      const video = document.querySelector('video'); Object.defineProperty(video, 'textTracks', { value: list });
      let text; const source = SubplayerCaptions.attach(video, value => { text = value; }); source.setEnabled(true);
      const initiallySelected = source.getSelectedTrack();
      const firstText = text;
      const options = document.querySelectorAll('li');
      options[1].classList.remove('active_2WE'); options[0].setAttribute('aria-selected', 'true'); options[1].setAttribute('aria-selected', 'false');
      await new Promise(resolve => setTimeout(resolve, 0));
      const switchedText = text, switchedTrack = source.getSelectedTrack();
      source.setPreferredTrack('Russian');
      options[0].setAttribute('aria-selected', 'false'); options[1].setAttribute('aria-selected', 'false');
      await new Promise(resolve => setTimeout(resolve, 0));
      const preferredText = text;
      source.dispose();
      return { initiallySelected, firstText, switchedTrack, switchedText, preferredText };
    });
    assert.deepEqual(result.initiallySelected, { label: 'Russian', language: 'ru' });
    assert.equal(result.firstText, 'Russian cue');
    assert.deepEqual(result.switchedTrack, { label: 'English', language: 'en' });
    assert.equal(result.switchedText, 'English cue');
    assert.equal(result.preferredText, 'Russian cue', 'saved track preference is used if the site no longer marks an active option');
  } finally { await browser.close(); }
});

test('manual track cycling is offered only when site selection is unknown and yields to site detection', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="video-js"><video></video><ul><li>English</li><li>Russian</li></ul></section>');
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    const result = await page.evaluate(() => {
      const english = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'English', language: 'en', mode: 'disabled', cues: [{}], activeCues: [{ text: 'English cue' }] });
      const russian = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'Russian', language: 'ru', mode: 'disabled', cues: [{}], activeCues: [{ text: 'Russian cue' }] });
      const list = Object.assign(new EventTarget(), { 0: english, 1: russian, length: 2 });
      const video = document.querySelector('video'); Object.defineProperty(video, 'textTracks', { value: list });
      let text; const source = SubplayerCaptions.attach(video, value => { text = value; }); source.setEnabled(true);
      const initiallyAvailable = source.getTrackControlState().available;
      const first = source.cycleTrack();
      const firstText = text;
      const second = source.cycleTrack();
      document.querySelectorAll('li')[0].classList.add('active');
      document.querySelectorAll('li')[0].setAttribute('aria-selected', 'true');
      source.refresh();
      const detected = { available: source.getTrackControlState().available, selected: source.getSelectedTrack(), text };
      const refusedCycle = source.cycleTrack();
      source.dispose();
      return { initiallyAvailable, first, firstText, second, detected, refusedCycle };
    });
    assert.equal(result.initiallyAvailable, true);
    assert.deepEqual(result.first, { label: 'Russian', language: 'ru' });
    assert.equal(result.firstText, 'Russian cue');
    assert.deepEqual(result.second, { label: 'English', language: 'en' });
    assert.deepEqual(result.detected, { available: false, selected: { label: 'English', language: 'en' }, text: 'English cue' });
    assert.equal(result.refusedCycle, null);
  } finally { await browser.close(); }
});

test('PlayerJS-style native subtitle tracks expose manual switching when no site track menu is present', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent('<div class="allplay__video-wrapper"><div class="active">English</div><video class="allplay__video" style="width:800px;height:450px"><track kind="captions" srclang="ru" label="Russian"><track kind="captions" srclang="en" label="English"></video></div>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      const russian = Object.assign(new EventTarget(), { kind: 'captions', label: 'Russian', language: 'ru', mode: 'disabled', cues: [{}], activeCues: [{ text: 'Russian cue' }] });
      const english = Object.assign(new EventTarget(), { kind: 'captions', label: 'English', language: 'en', mode: 'disabled', cues: [{}], activeCues: [{ text: 'English cue' }] });
      Object.defineProperty(video, 'textTracks', { value: Object.assign(new EventTarget(), { 0: russian, 1: english, length: 2 }) });
    });
    await inject(page);
    await page.evaluate(() => window.extensionMessage({ action: 'settings', open: true }));
    const switchButton = page.getByRole('button', { name: /Switch subtitle track/ });
    await switchButton.waitFor({ state: 'visible' });
    assert.match(await switchButton.textContent(), /English/);
    await switchButton.click();
    assert.match(await switchButton.textContent(), /Russian/);
  } finally { await browser.close(); }
});

test('native track switching reads only the selected language and preserves player changes', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<video></video>');
    await page.addScriptTag({ path: 'extension/subtitles.js' });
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

async function withDomCueSource(check) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<section class="screen-player"><video></video><div class="player-subs"><div class="sub-line sub-en">Before. Current fragment</div><div class="sub-line sub-ru">Другой язык</div></div></section>');
    await page.evaluate(() => {
      window.now = 5; window.isSeeking = false; window.mediaSource = 'episode-1';
      window.trackList = new EventTarget(); trackList.length = 0;
      const video = document.querySelector('video');
      Object.defineProperties(video, {
        currentTime: { configurable: true, get: () => window.now },
        duration: { configurable: true, get: () => 120 },
        seeking: { configurable: true, get: () => window.isSeeking },
        currentSrc: { configurable: true, get: () => window.mediaSource },
        textTracks: { configurable: true, value: trackList }
      });
    });
    await page.addScriptTag({ path: 'extension/subtitles.js' });
    await page.addScriptTag({ path: 'extension/captions.js' });
    await page.evaluate(() => {
      window.source = SubplayerCaptions.attach(document.querySelector('video'), () => {});
      source.setEnabled(true);
    });
    await check(page);
  } finally { await browser.close(); }
}

test('DOM caption sources expose estimated paused context and completed primary cue history', async () => {
  await withDomCueSource(async page => {
    const initial = [
      { start: 3, end: 3 + 4 * 7 / 21, text: 'Before.', estimated: true },
      { start: 3 + 4 * 7 / 21, end: 7, text: 'Current fragment', estimated: true }
    ];
    assert.deepEqual(await page.evaluate(() => source.getSelectedCues()), initial);
    assert.deepEqual(await page.evaluate(() => {
      const cues = source.getSelectedCues(); cues[0].text = 'Mutated copy';
      return source.getSelectedCues();
    }), initial);
    const changed = await page.evaluate(() => {
      window.now = 6.5; document.querySelector('.sub-en').textContent = 'Next sentence.';
      source.refresh(); return source.getSelectedCues();
    });
    assert.deepEqual(changed, [
      { start: 3, end: 3 + 8 / 24 * 3.5, text: 'Before.', estimated: true },
      { start: 3 + 8 / 24 * 3.5, end: 6.5, text: 'Current fragment', estimated: true },
      { start: 6.5, end: 8.5, text: 'Next sentence.', estimated: true }
    ]);
    assert.deepEqual(await page.evaluate(() => {
      window.now = 7; document.querySelector('.sub-en').textContent = '';
      source.refresh(); return source.getSelectedCues();
    }), [
      { start: 3, end: 3 + 8 / 24 * 3.5, text: 'Before.', estimated: true },
      { start: 3 + 8 / 24 * 3.5, end: 6.5, text: 'Current fragment', estimated: true },
      { start: 6.5, end: 7, text: 'Next sentence.', estimated: true }
    ]);
  });
});

test('DOM cue observation separates seeks and clears old source, player and disabled history', async () => {
  await withDomCueSource(async page => {
    const sought = await page.evaluate(() => {
      const video = document.querySelector('video');
      window.now = 6; video.dispatchEvent(new Event('timeupdate'));
      window.now = 50; window.isSeeking = true; video.dispatchEvent(new Event('seeking'));
      const seeking = source.getSelectedCues();
      document.querySelector('.sub-en').textContent = 'At destination.';
      window.isSeeking = false; video.dispatchEvent(new Event('seeked'));
      return { seeking, after: source.getSelectedCues() };
    });
    const before = [
      { start: 3, end: 4, text: 'Before.', estimated: true },
      { start: 4, end: 6, text: 'Current fragment', estimated: true }
    ];
    assert.deepEqual(sought.seeking, before);
    assert.deepEqual(sought.after, [
      ...before,
      { start: 48, end: 52, text: 'At destination.', estimated: true }
    ]);
    const replaced = await page.evaluate(() => {
      window.mediaSource = 'episode-2'; window.now = 1;
      document.querySelector('.sub-en').textContent = 'New source.';
      source.refresh(); return source.getSelectedCues();
    });
    assert.deepEqual(replaced, [{ start: 0, end: 3, text: 'New source.', estimated: true }]);
    const moved = await page.evaluate(() => {
      const player = document.createElement('section'); player.className = 'screen-player';
      player.innerHTML = '<div class="player-subs"><div class="sub-line sub-en">New player.</div></div>';
      document.body.append(player); player.prepend(document.querySelector('video'));
      source.refresh(); return source.getSelectedCues();
    });
    assert.deepEqual(moved, [{ start: 0, end: 3, text: 'New player.', estimated: true }]);
    assert.deepEqual(await page.evaluate(() => { source.setEnabled(false); return source.getSelectedCues(); }), []);
    assert.deepEqual(await page.evaluate(() => { source.setEnabled(true); return source.getSelectedCues(); }), moved);
  });
});

test('native track timing replaces DOM history and track removal starts fresh DOM observations', async () => {
  await withDomCueSource(async page => {
    assert.deepEqual(await page.evaluate(() => {
      const track = new EventTarget();
      Object.assign(track, { kind: 'subtitles', language: 'en', mode: 'showing', cues: [{ startTime: 1, endTime: 10, text: 'Native sentence.' }], activeCues: [] });
      trackList[0] = track; trackList.length = 1; trackList.dispatchEvent(new Event('addtrack'));
      return source.getSelectedCues();
    }), [{ start: 1, end: 10, text: 'Native sentence.' }]);
    assert.deepEqual(await page.evaluate(() => {
      window.now = 9; document.querySelector('.sub-en').textContent = 'DOM restored.';
      trackList.length = 0; delete trackList[0]; trackList.dispatchEvent(new Event('removetrack'));
      return source.getSelectedCues();
    }), [{ start: 7, end: 11, text: 'DOM restored.', estimated: true }]);
  });
});

test('DOM caption history remains bounded and does not bridge unreported playback jumps', async () => {
  await withDomCueSource(async page => {
    const cues = await page.evaluate(() => {
      const caption = document.querySelector('.sub-en');
      for (let index = 1; index <= 5050; index++) {
        window.now = 5 + index / 100; caption.textContent = `Cue ${index}.`; source.refresh();
      }
      return source.getSelectedCues();
    });
    assert.equal(cues.length, 5001); // 5,000 completed cues plus the current cue
    assert.equal(cues.at(-1).text, 'Cue 5050.');
    assert.ok(cues.every(cue => cue.end > cue.start && cue.estimated));
    const afterJump = await page.evaluate(() => {
      window.now = 100; document.querySelector('.sub-en').textContent = 'After jump.';
      source.refresh(); return source.getSelectedCues();
    });
    assert.deepEqual(afterJump.at(-1), { start: 98, end: 102, text: 'After jump.', estimated: true });
    assert.ok(afterJump.every(cue => cue.end - cue.start <= 4));
  });
});

test('Player controls target the visible YouTube player instead of stale previews', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<div id="inline-preview-player" class="html5-video-player"><video></video></div>
      <div id="movie_player" class="html5-video-player"><video style="display:block;width:800px;height:450px"></video>
      <div class="ytp-chrome-bottom" style="position:absolute;bottom:0;width:800px;height:70px"></div></div>`);
    await inject(page);
    await page.locator('#inline-preview-player video').dispatchEvent('pointerdown');
    await page.locator('#inline-preview-player').evaluate(el => { el.hidden = true; });
    await page.evaluate(() => window.extensionMessage({ action: 'settings', open: true }));
    const bar = page.locator('#movie_player .bar');
    assert.ok(await bar.isVisible());
    const box = await bar.boundingBox();
    assert.ok(box.y + box.height <= (await page.locator('.ytp-chrome-bottom').boundingBox()).y);
    await bar.getByText('Close settings').click();
    assert.equal(await bar.isVisible(), false);
  } finally { await browser.close(); }
});

test('rapid Subplayer off/on recovers when YouTube applies CC changes asynchronously', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="html5-video-player"><video></video><button class="ytp-subtitles-button" aria-pressed="false">CC</button><div class="ytp-caption-segment"></div></div>');
    await page.evaluate(() => {
      const button = document.querySelector('button');
      button.onclick = () => {
        const next = button.getAttribute('aria-pressed') === 'false';
        setTimeout(() => {
          button.setAttribute('aria-pressed', String(next));
          document.querySelector('.ytp-caption-segment').textContent = next ? 'Ready' : '';
        }, 40);
      };
    });
    await inject(page);
    await page.locator('.word').waitFor({ timeout: 3000 });
    await page.evaluate(async () => {
      for (const enabled of [false, true, true]) await window.extensionMessage({ action: 'toggle', enabled });
    });
    await page.waitForFunction(() => document.querySelector('button').getAttribute('aria-pressed') === 'false', null, { timeout: 3000 });
    await page.waitForFunction(() => document.querySelector('button').getAttribute('aria-pressed') === 'true', null, { timeout: 3000 });
    assert.equal(await page.locator('.word').isVisible(), true);
  } finally { await browser.close(); }
});
