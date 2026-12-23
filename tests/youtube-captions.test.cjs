const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function launch(loadScripts = true, url = 'https://www.youtube.com/watch?v=sFck88rcl4s') {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext();
  await context.route('https://www.youtube.com/**', route => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><body><div class="html5-video-player"><video style="width:640px;height:360px"></video><button class="ytp-subtitles-button" aria-pressed="true"></button></div></body></html>'
  }));
  await context.route('https://example.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body><div class="html5-video-player"><video style="width:640px;height:360px"></video></div></body></html>' }));
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__resourceEntries = [];
    window.__performanceObservers = [];
    window.__resourceEntryTime = 0;
    performance.getEntriesByType = type => type === 'resource' ? window.__resourceEntries.slice() : [];
    window.PerformanceObserver = class {
      constructor(callback) { this.callback = callback; window.__performanceObservers.push(this); }
      observe() {}
      disconnect() {}
    };
    window.emitTimedText = name => {
      const entry = { name, startTime: ++window.__resourceEntryTime };
      window.__resourceEntries.push(entry);
      window.__performanceObservers.forEach(observer => observer.callback({ getEntries: () => [entry] }, observer));
    };
  });
  await page.goto(url);
  await page.evaluate(() => {
    window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true }) } };
    window.fetchRequests = [];
    window.fetch = async url => {
      window.fetchRequests.push(String(url));
      return { ok: true, headers: { get: () => null }, text: async () => window.youtubeResponse };
    };
  });
  if (loadScripts) await loadExtension(page);
  return { browser, page };
}

async function loadExtension(page) {
  for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
}

const json3 = events => JSON.stringify({ events });

test('YouTube JSON3 and XML response formats parse into timed cues', async () => {
  const { browser, page } = await launch();
  try {
    const parsed = await page.evaluate(() => ({
      json: SubplayerSubtitles.parseYoutube(JSON.stringify({ events: [
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hello ' }, { utf8: 'world.' }] },
        { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'Next sentence.' }] }
      ] })),
      legacy: SubplayerSubtitles.parseYoutube('<transcript><text start="1" dur="2">Hello &amp; goodbye</text></transcript>'),
      srv3: SubplayerSubtitles.parseYoutube('<timedtext><body><p t="1000" d="2000"><s>Hello </s><s>world.</s></p></body></timedtext>')
    }));
    assert.deepEqual(parsed.json, [
      { start: 1, end: 3, text: 'Hello world.' },
      { start: 3, end: 5, text: 'Next sentence.' }
    ]);
    assert.deepEqual(parsed.legacy, [{ start: 1, end: 3, text: 'Hello & goodbye' }]);
    assert.deepEqual(parsed.srv3, [{ start: 1, end: 3, text: 'Hello world.' }]);
  } finally { await browser.close(); }
});

test('YouTube player request loads full future captions once and exposes them to sentence export', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.youtubeResponse = `<transcript><text start="10" dur="2">Selected sentence</text><text start="12" dur="2">continues.</text><text start="14" dur="2">Future sentence boundary.</text></transcript>`;
      const video = document.querySelector('video');
      Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 10.5 });
      const caption = document.createElement('div');
      caption.className = 'ytp-caption-segment';
      caption.textContent = 'Selected sentence';
      document.querySelector('.html5-video-player').append(caption);
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=srv3');
    });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues().some(cue => cue.text === 'Future sentence boundary.'));
    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.currentTime = 10.5;
      video.dispatchEvent(new Event('timeupdate'));
    });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.waitFor();
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Selected sentence continues.');
    assert.ok(await panel.locator('.audio-marker').evaluateAll(nodes => nodes.some(node => node.title === 'Future sentence boundary.')));
    assert.deepEqual(await page.evaluate(() => window.fetchRequests), ['https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=srv3']);
    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.dispatchEvent(new Event('timeupdate'));
      document.querySelector('video').__subplayerState.captionSource.refresh();
    });
    assert.deepEqual(await page.evaluate(() => window.fetchRequests), ['https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=srv3'], 'unchanged request URL is not fetched twice');
  } finally { await browser.close(); }
});

for (const fixture of [
  { name: 'missing active word uses visible-caption fallback instead of a distant matching sentence', active: 'Cisco router interfaces are disabled by default.', sentence: 'We deliberately turn them on.', low: 9, high: 13, estimated: true },
  { name: 'active partial caption match takes priority over a distant exact caption match', active: 'We deliberately enable the interfaces.', sentence: 'We deliberately enable the interfaces.', low: 10, high: 14, estimated: false }
]) {
  test(fixture.name, async () => {
    const { browser, page } = await launch();
    try {
      await page.evaluate(active => {
        window.youtubeResponse = `<transcript><text start="10" dur="4">${active}</text><text start="20" dur="4">We deliberately turn them on.</text></transcript>`;
        const video = document.querySelector('video');
        Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
        Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 11 });
        const caption = document.createElement('div');
        caption.className = 'ytp-caption-segment';
        caption.textContent = 'We deliberately turn them on.';
        document.querySelector('.html5-video-player').append(caption);
        window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=srv3');
      }, fixture.active);
      await page.waitForFunction(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues().length === 2);
      await page.getByRole('button', { name: 'deliberately', exact: true }).click();
      await page.getByRole('button', { name: '+ Anki', exact: true }).click();
      const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
      assert.equal(await panel.locator('[name=sentence]').inputValue(), fixture.sentence);
      const wordTime = fixture.low + ('We '.length + 'deliberately'.length / 2) / fixture.sentence.length * 4;
      const start = Number(await panel.getByLabel('Audio start').inputValue());
      const end = Number(await panel.getByLabel('Audio end').inputValue());
      assert.ok(start <= wordTime && wordTime <= end, `range ${start}–${end} contains clicked word estimate ${wordTime}`);
      assert.ok(start >= fixture.low && end <= fixture.high);
      if (fixture.estimated) assert.match(await panel.locator('.audio-note').textContent(), /Estimated timing/);
    } finally { await browser.close(); }
  });
}

test('Anki waits for in-flight YouTube captions before opening the editable sentence form', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.pendingCaptionFetch = null;
      window.fetch = url => new Promise(resolve => { window.pendingCaptionFetch = { url: String(url), resolve }; });
      const video = document.querySelector('video');
      Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 10.5 });
      const caption = document.createElement('div');
      caption.className = 'ytp-caption-segment';
      caption.textContent = 'Selected';
      document.querySelector('.html5-video-player').append(caption);
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
    });
    await page.waitForFunction(() => window.pendingCaptionFetch !== null);
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    const dictionary = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    const anki = dictionary.getByRole('button', { name: '+ Anki', exact: true });
    await anki.click();
    const loading = dictionary.getByRole('button', { name: /Loading subtitles/ });
    await loading.waitFor();
    assert.equal(await loading.isDisabled(), true);
    assert.equal(await page.getByRole('dialog', { name: 'Anki Export', exact: true }).count(), 0);

    await page.evaluate(() => window.pendingCaptionFetch.resolve({
      ok: true,
      headers: { get: () => null },
      text: async () => JSON.stringify({ events: [
        { tStartMs: 10000, dDurationMs: 2000, segs: [{ utf8: 'Selected sentence' }] },
        { tStartMs: 12000, dDurationMs: 2000, segs: [{ utf8: 'continues.' }] },
        { tStartMs: 14000, dDurationMs: 2000, segs: [{ utf8: 'Future sentence boundary.' }] }
      ] })
    }));
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.waitFor();
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Selected sentence continues.');
    assert.ok(await panel.locator('.audio-marker').evaluateAll(nodes => nodes.some(node => node.title === 'Future sentence boundary.')));
  } finally { await browser.close(); }
});

test('Dismissing dictionary while YouTube captions are loading does not reopen export later', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.pendingCaptionFetch = null;
      window.fetch = url => new Promise(resolve => { window.pendingCaptionFetch = { url: String(url), resolve }; });
      const video = document.querySelector('video');
      Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 10.5 });
      const caption = document.createElement('div');
      caption.className = 'ytp-caption-segment';
      caption.textContent = 'Selected';
      document.querySelector('.html5-video-player').append(caption);
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
    });
    await page.waitForFunction(() => window.pendingCaptionFetch !== null);
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    const dictionary = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await dictionary.getByRole('button', { name: '+ Anki', exact: true }).click();
    await dictionary.getByRole('button', { name: /Loading subtitles/ }).waitFor();
    await dictionary.getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(() => window.pendingCaptionFetch.resolve({
      ok: true,
      headers: { get: () => null },
      text: async () => JSON.stringify({ events: [{ tStartMs: 10000, dDurationMs: 2000, segs: [{ utf8: 'Selected sentence.' }] }] })
    }));
    await page.waitForTimeout(50);
    assert.equal(await page.getByRole('dialog', { name: 'Anki Export', exact: true }).count(), 0);
    assert.equal(await page.getByRole('dialog', { name: 'Dictionary', exact: true }).count(), 0);
  } finally { await browser.close(); }
});

test('YouTube timedtext resource observed before attachment is acquired from buffered entries', async () => {
  const { browser, page } = await launch(false);
  try {
    await page.evaluate(() => {
      window.youtubeResponse = JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Buffered cue.' }] }] });
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
    });
    await loadExtension(page);
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues().some(cue => cue.text === 'Buffered cue.'));
    assert.deepEqual(await page.evaluate(() => window.fetchRequests), ['https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3']);
  } finally { await browser.close(); }
});

test('YouTube metadata loads complete rolling subtitles before playback or a timedtext request', async () => {
  const { browser, page } = await launch(false);
  const url = 'https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3';
  try {
    await page.evaluate(url => {
      const data = {
        videoDetails: { videoId: 'sFck88rcl4s' },
        captions: { playerCaptionsTracklistRenderer: {
          captionTracks: [
            { baseUrl: 'https://example.com/api/timedtext?v=sFck88rcl4s&lang=en' },
            { baseUrl: '/api/timedtext?v=previous-video&lang=en' },
            { baseUrl: '/api/timedtext?v=sFck88rcl4s&lang=en&sq=0' },
            { baseUrl: url }
          ]
        } }
      };
      document.querySelector('.html5-video-player').getPlayerResponse = () => data;
      window.youtubeResponse = JSON.stringify({ events: [
        { tStartMs: 1000, dDurationMs: 5000, segs: [{ utf8: 'We' }] },
        { tStartMs: 2000, dDurationMs: 5000, segs: [{ utf8: 'We need' }] },
        { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'We need help.' }] },
        { tStartMs: 20000, dDurationMs: 2000, segs: [{ utf8: 'Another sentence.' }] }
      ] });
    }, url);
    await loadExtension(page);
    await page.waitForFunction(() => document.querySelector('video').__subplayerState?.captionSource.transcriptSource().count === 2);
    const result = await page.evaluate(async () => {
      const video = document.querySelector('video');
      const source = video.__subplayerState.captionSource;
      return { requests: window.fetchRequests, paused: video.paused, time: video.currentTime,
        partial: !!source.transcriptSource().partial, cues: source.getSelectedCues({ transcript: true }) };
    });
    assert.deepEqual(result, { requests: [url], paused: true, time: 0, partial: false, cues: [
      { start: 1, end: 5, text: 'We need help.', estimated: true },
      { start: 20, end: 22, text: 'Another sentence.', estimated: false }
    ] });
  } finally { await browser.close(); }
});

test('DOM fallback hides growing fragments, collapses overlapping captions and avoids replay duplicates', async () => {
  const { browser, page } = await launch();
  try {
    const rows = await page.evaluate(() => {
      const video = document.querySelector('video');
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 });
      const source = video.__subplayerState.captionSource;
      const caption = document.createElement('span');
      caption.className = 'ytp-caption-segment';
      document.querySelector('.html5-video-player').append(caption);
      const sample = (time, text) => {
        video.currentTime = time;
        caption.textContent = text;
        video.dispatchEvent(new Event('timeupdate'));
        return source.getSelectedCues({ transcript: true });
      };
      const drafts = [sample(1, 'Today'), sample(1.2, 'Today we need'), sample(1.5, 'we need to'), sample(1.7, 'we need to che')];
      const completed = sample(2, 'need to check.');
      const finished = sample(3, '');
      video.dispatchEvent(new Event('seeking'));
      sample(1, 'Today we need to check.');
      const replay = sample(3, '');
      sample(6, 'Today we need to check.');
      const repeated = sample(7, '');
      const partial = source.transcriptSource().partial;
      const wordDrafts = [sample(8, 'I'), sample(8.2, 'went')].map(cues => cues.length);
      const wordCue = sample(8.4, 'home.').at(-1);
      sample(9, 'Old video.');
      history.pushState({}, '', '/watch?v=new-video');
      window.dispatchEvent(new Event('yt-navigate-finish'));
      const stale = source.getSelectedCues({ transcript: true });
      const next = sample(1, 'New video.');
      return { drafts, completed, finished, replay, repeated, wordDrafts, wordCue, partial, stale, next };
    });
    assert.deepEqual(rows.drafts, [[], [], [], []]);
    assert.deepEqual(rows.completed.map(cue => cue.text), ['Today we need to check.']);
    assert.deepEqual(rows.finished, [{ start: 1, end: 3, text: 'Today we need to check.', estimated: true }]);
    assert.deepEqual(rows.replay, rows.finished);
    assert.deepEqual(rows.repeated.map(cue => [cue.start, cue.end, cue.text]), [
      [1, 3, 'Today we need to check.'], [4, 7, 'Today we need to check.']
    ]);
    assert.deepEqual(rows.wordDrafts, [2, 2]);
    assert.equal(rows.wordCue.text, 'I went home.');
    assert.equal(rows.partial, true);
    assert.deepEqual(rows.stale, []);
    assert.deepEqual(rows.next.map(cue => cue.text), ['New video.']);
  } finally { await browser.close(); }
});

test('timedtext resources from non-YouTube pages are ignored', async () => {
  const { browser, page } = await launch(true, 'https://example.com/watch?v=sFck88rcl4s');
  try {
    await page.evaluate(() => window.emitTimedText('https://example.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3'));
    await page.waitForTimeout(20);
    assert.deepEqual(await page.evaluate(() => window.fetchRequests), []);
  } finally { await browser.close(); }
});

test('YouTube full-track fetch failure keeps DOM fallback and native cues take priority', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.fetch = async url => { window.fetchRequests.push(String(url)); throw new Error('offline'); };
      const video = document.querySelector('video');
      video.currentTime = 4;
      const caption = document.createElement('div');
      caption.className = 'ytp-caption-segment';
      caption.textContent = 'DOM fallback caption.';
      document.querySelector('.html5-video-player').append(caption);
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
      video.dispatchEvent(new Event('timeupdate'));
    });
    await page.waitForFunction(() => window.fetchRequests.length === 1);
    const fallback = await page.evaluate(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues());
    assert.ok(fallback.some(cue => cue.text === 'DOM fallback caption.' && cue.estimated));

    const native = await page.evaluate(() => {
      const video = document.querySelector('video');
      const cue = { startTime: 1, endTime: 3, text: 'Native caption.' };
      const track = Object.assign(new EventTarget(), { kind: 'subtitles', label: 'English', language: 'en', mode: 'disabled', cues: [cue], activeCues: [cue] });
      const list = Object.assign(new EventTarget(), { 0: track, length: 1 });
      Object.defineProperty(video, 'textTracks', { configurable: true, value: list });
      video.__subplayerState.captionSource.refresh();
      return video.__subplayerState.captionSource.getSelectedCues();
    });
    assert.deepEqual(native, [{ start: 1, end: 3, text: 'Native caption.' }]);
  } finally { await browser.close(); }
});

test('oversized streamed captions are cancelled and DOM history remains available', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.streamCancelled = false;
      window.fetch = async () => new Response(new ReadableStream({
        pull(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(2 * 1024 * 1024 + 1))); },
        cancel() { window.streamCancelled = true; }
      }));
      const video = document.querySelector('video');
      video.currentTime = 4;
      const caption = document.createElement('div');
      caption.className = 'ytp-caption-segment';
      caption.textContent = 'DOM fallback after oversized response.';
      document.querySelector('.html5-video-player').append(caption);
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
      video.dispatchEvent(new Event('timeupdate'));
    });
    await page.waitForFunction(() => window.streamCancelled);
    const cues = await page.evaluate(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues());
    assert.ok(cues.some(cue => cue.text === 'DOM fallback after oversized response.' && cue.estimated));
  } finally { await browser.close(); }
});

test('YouTube responses are invalidated by newer tracks, navigation, and disposal', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      window.pendingFetches = [];
      window.fetch = url => new Promise(resolve => window.pendingFetches.push({ url: String(url), resolve }));
      window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&fmt=json3');
    });
    await page.waitForFunction(() => window.pendingFetches.length === 1);
    await page.evaluate(() => window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=fr&fmt=json3'));
    await page.waitForFunction(() => window.pendingFetches.length === 2);
    await page.evaluate(() => {
      const response = events => ({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ events }) });
      window.pendingFetches[0].resolve(response([{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Stale English.' }] }]));
      window.pendingFetches[1].resolve(response([{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Current French.' }] }]));
    });
    await page.waitForFunction(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues().some(cue => cue.text === 'Current French.'));
    const cues = await page.evaluate(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues());
    assert.ok(cues.some(cue => cue.text === 'Current French.'));
    assert.ok(!cues.some(cue => cue.text === 'Stale English.'));

    await page.evaluate(() => window.emitTimedText('https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=de&fmt=json3'));
    await page.waitForFunction(() => window.pendingFetches.length === 3);
    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=next-video');
      document.querySelector('video').dispatchEvent(new Event('timeupdate'));
      window.pendingFetches[2].resolve({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Stale after navigation.' }] }] }) });
    });
    await page.waitForTimeout(0);
    let afterNavigation = await page.evaluate(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues());
    assert.ok(!afterNavigation.some(cue => cue.text === 'Stale after navigation.'));

    await page.evaluate(() => window.emitTimedText('https://www.youtube.com/api/timedtext?v=next-video&lang=en&fmt=json3'));
    await page.waitForFunction(() => window.pendingFetches.length === 4);
    await page.evaluate(() => {
      document.querySelector('video').__subplayerState.captionSource.dispose();
      window.pendingFetches[3].resolve({ ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Stale after disposal.' }] }] }) });
    });
    await page.waitForTimeout(0);
    const afterDispose = await page.evaluate(() => document.querySelector('video').__subplayerState.captionSource.getSelectedCues());
    assert.deepEqual(afterDispose, []);
  } finally { await browser.close(); }
});

test('YouTube English auto captions override a translated DOM and follow a switch to Russian', async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => {
      const player = document.querySelector('.html5-video-player');
      player.insertAdjacentHTML('beforeend', `<div class="ytp-menuitem"><span class="ytp-menuitem-label">Субтитры</span><span class="ytp-menuitem-content">Английский (создано автоматически)</span></div>
        <span class="ytp-caption-segment">Русский перевод</span>`);
      window.fetch = async url => ({ ok: true, headers: new Headers(), text: async () =>
        `<transcript><text start="0" dur="5">${url.includes('tlang=ru') ? 'Русский перевод' : 'Original English'}</text></transcript>` });
      const url = 'https://www.youtube.com/api/timedtext?v=sFck88rcl4s&lang=en&kind=asr';
      window.emitTimedText(url);
      window.emitTimedText(url + '&tlang=ru');
    });
    const read = () => page.evaluate(async () => {
      const state = document.querySelector('video').__subplayerState;
      await state.captionSource.whenCuesReady();
      return [state.caption.textContent, state.captionSource.getSelectedCues()[0]?.text];
    });
    assert.deepEqual(await read(), ['Original English', 'Original English']);
    await page.evaluate(() => {
      const video = document.querySelector('video');
      const cue = { startTime: 0, endTime: 5, text: 'Русский перевод' };
      const russian = Object.assign(new EventTarget(), { kind: 'captions', language: 'ru', mode: 'showing', cues: [cue], activeCues: [cue] });
      Object.defineProperty(video, 'textTracks', { value: [russian] });
      video.dispatchEvent(new Event('timeupdate'));
    });
    assert.deepEqual(await read(), ['Original English', 'Original English']);
    await page.locator('.ytp-menuitem-content').evaluate(el => { el.textContent = 'Русский'; });
    assert.deepEqual(await read(), ['Русский перевод', 'Русский перевод']);
  } finally { await browser.close(); }
});
