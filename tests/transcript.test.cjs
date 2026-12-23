const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function fixture(t, setup, width = 1200) {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox' ? await firefox.launch()
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 660 } });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.setContent('<div class="screen-player"><video style="width:800px;height:450px"></video></div>');
  await page.evaluate(() => {
    const video = window.video = document.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 600 });
    Object.defineProperty(video, 'currentTime', { value: 1, writable: true });
    window.tick = time => { video.currentTime = time; video.dispatchEvent(new Event('timeupdate')); };
    window.requests = [];
    window.data = { subtitleAppearance: { secondaryLanguage: 'ru' } };
    window.browser = { storage: { local: { get: async () => structuredClone(data), set: async value => Object.assign(data, value) }, onChanged: { addListener(fn) { window.storageChanged = fn; } } },
      runtime: { onMessage: { addListener(fn) { window.receive = fn; } }, sendMessage: async message => {
        requests.push(message);
        return { ok: true, result: { translation: 'уходить', sentenceTranslation: 'Я как раз собирался уходить.' } };
      } } };
  });
  if (setup) await page.evaluate(setup);
  for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
  return page;
}

async function load(page) {
  await page.locator('input[type=file]').setInputFiles({ name: 'sample.srt', mimeType: 'text/plain', buffer: Buffer.from(
    '1\n00:00:00,000 --> 00:00:03,000\nLeave it.\n\n2\n00:00:04,000 --> 00:00:06,000\nHe leaves.\n\n' +
    '3\n00:00:08,000 --> 00:00:11,000\nI was just about to leave.\n\n4\n00:00:12,000 --> 00:00:14,000\nYou would’ve turned it off.\n') });
  await page.locator('.caption .word').first().waitFor();
}

test('transcript seeks with delay, filters and bookmarks without opening a word popup', async t => {
  const page = await fixture(t);
  await load(page);
  await page.keyboard.press('Alt+Shift+O');
  await page.locator('.delay-control input').fill('1');
  assert.equal(await page.getByRole('button', { name: 'Transcript', exact: true }).count(), 0);
  await page.evaluate(() => receive({ action: 'transcript' }));
  const panel = page.locator('.transcript'), rows = panel.locator('.transcript-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);
  assert.ok((await panel.boundingBox()).x < (await page.locator('video').boundingBox()).x + 800, 'in-page transcript action is the overlay');
  assert.equal(await rows.nth(2).locator('.timestamp').textContent(), '00:09');
  await rows.nth(1).locator('.timestamp').click();
  assert.equal(await page.evaluate(() => video.currentTime), 5);
  await panel.locator('[aria-current] .transcript-token', { hasText: 'leaves' }).waitFor();
  await rows.nth(2).locator('.bookmark').click();
  await panel.getByLabel('Bookmarks only').click();
  assert.equal(await rows.count(), 1);
  assert.ok(await page.evaluate(() => Object.keys(data).some(key => key.startsWith('transcript:') && data[key].length === 1)));
  await panel.getByLabel('Bookmarks only').click();
  const search = panel.getByRole('searchbox');
  await search.fill('LEAVE'); assert.equal(await rows.count(), 3);
  await rows.nth(2).getByText('leave', { exact: true }).click();
  assert.equal(await page.evaluate(() => video.currentTime), 9);
  assert.equal(await page.getByRole('dialog', { name: 'Dictionary' }).count(), 0);
  assert.equal(await page.evaluate(() => requests.some(r => r.action === 'lookup')), false);
  await panel.getByRole('button', { name: 'Whole word' }).click();
  assert.equal(await rows.count(), 2);
  assert.deepEqual(await panel.locator('.hit').allTextContents(), ['Leave', 'leave']);
  await panel.getByLabel('Close transcript').click(); assert.equal(await panel.count(), 0);
});

test('transcript command clears previous search and filters and resumes following', async t => {
  const page = await fixture(t);
  await load(page);
  const panel = page.locator('.transcript'), search = panel.getByRole('searchbox');
  const toggle = () => page.evaluate(() => receive({ action: 'transcript' }));
  await toggle();
  await search.fill('leave');
  await panel.getByRole('button', { name: 'Whole word' }).click();
  await panel.getByLabel('Bookmarks only').click();
  await panel.getByRole('button', { name: 'Follow' }).click();
  assert.equal(await panel.locator('.transcript-row').count(), 0);
  await toggle(); await toggle();
  assert.equal(await search.inputValue(), '');
  assert.equal(await panel.locator('.transcript-row').count(), 4);
  assert.deepEqual(await panel.locator('[aria-pressed=true]').allTextContents(), ['Follow']);
});

test('Firefox sidebar renders a full track, follows automatically, and seeks without opening a word popup', async t => {
  const page = await fixture(t);
  await load(page);
  const before = await page.locator('video').boundingBox();
  const side = await page.context().browser().newPage();
  side.setDefaultTimeout(6000);
  await side.setViewportSize({ width: 259, height: 600 });
  await side.exposeFunction('relay', message => page.evaluate(msg => receive(msg), message));
  await side.addInitScript(() => {
    window.browser = {
      tabs: { query: async () => [{ id: 42 }], sendMessage: (_, message) => relay(message),
        onActivated: { addListener() {} }, onUpdated: { addListener() {} } },
      sidebarAction: { close() { window.closedSidebar = true; } }
    };
  });
  const manifest = require('../extension/manifest.json');
  assert.equal(manifest.sidebar_action.open_at_install, false);
  await side.goto(require('node:url').pathToFileURL('extension/' + manifest.sidebar_action.default_panel).href);
  const rows = side.locator('.transcript-row');
  await rows.nth(3).waitFor();
  assert.equal(await page.locator('.transcript').count(), 0);
  assert.deepEqual(await page.locator('video').boundingBox(), before);
  const word = rows.last().getByText('off', { exact: true });
  await word.hover();
  assert.equal(await side.locator('.expression-hover').count(), 0);
  await word.click();
  await page.waitForFunction(() => video.currentTime === 12);
  assert.equal(await page.getByRole('dialog', { name: 'Dictionary' }).count(), 0);
  assert.equal(await page.evaluate(() => requests.some(r => r.action === 'lookup')), false);
  await rows.nth(1).locator('.timestamp').click();
  await side.locator('[aria-current]').getByText('leaves', { exact: true }).waitFor();
  await side.getByRole('searchbox').fill('leave');
  await side.getByRole('button', { name: 'Whole word' }).click();
  assert.equal(await rows.count(), 2);
  assert.equal(await side.locator('.hit').count(), 0);
  await side.reload(); await rows.nth(3).waitFor();
  assert.equal(await side.getByRole('searchbox').inputValue(), '');
  const follow = side.getByRole('button', { name: 'Follow' });
  await side.locator('.transcript-list').dispatchEvent('wheel');
  assert.equal(await follow.getAttribute('aria-pressed'), 'false');
  await side.locator('button[aria-pressed=true]', { hasText: 'Follow' }).waitFor();
  await side.getByLabel('Close transcript').click();
  assert.equal(await side.evaluate(() => closedSidebar), true);
});

test('long native track follows playback across pages, shows secondary text, switches tracks and honors hide', async t => {
  const page = await fixture(t, () => {
    const make = (language, mode, count) => {
      const cues = Array.from({ length: count }, (_, i) => ({ text: (language === 'en' ? 'Line ' : 'Строка ') + i, startTime: i * 2, endTime: i * 2 + 2 }));
      const track = Object.assign(new EventTarget(), { kind: 'subtitles', language, mode, cues });
      Object.defineProperty(track, 'activeCues', { get: () => cues.filter(cue => cue.startTime <= video.currentTime && video.currentTime < cue.endTime) });
      return track;
    };
    const tracks = Object.assign(new EventTarget(), { 0: make('en', 'showing', 160), 1: make('ru', 'disabled', 130), length: 2 });
    Object.defineProperty(video, 'textTracks', { value: tracks });
  }, 840);
  await page.evaluate(() => receive({ action: 'transcript' }));
  const panel = page.locator('.transcript');
  await panel.getByText('Строка 0', { exact: true }).waitFor();
  const caption = await page.locator('.caption').boundingBox();
  assert.ok((await panel.boundingBox()).x < 800);
  assert.ok(caption.x + caption.width <= (await panel.boundingBox()).x, 'sidebar leaves room for the video captions');
  await page.evaluate(() => tick(242));
  await panel.getByText('Строка 121', { exact: true }).waitFor();
  assert.ok(await panel.locator('.transcript-list').evaluate(list => list.scrollTop > 0));
  await panel.getByLabel('Previous results').click();
  assert.equal(await panel.getByRole('button', { name: 'Follow' }).getAttribute('aria-pressed'), 'false');
  await panel.getByRole('button', { name: 'Follow' }).click();
  await panel.getByText('Строка 121', { exact: true }).waitFor();
  await page.evaluate(() => video.__subplayerState.captionSource.cycleTrack());
  await panel.locator('[aria-current] .transcript-token', { hasText: 'Строка' }).waitFor();
  await page.evaluate(() => receive({ action: 'toggle', enabled: false }));
  assert.equal(await panel.isVisible(), false);
  await page.evaluate(() => video.remove());
  assert.equal(await panel.count(), 0);
});

test('live-only players label and extend observed history without translating in bulk', async t => {
  const page = await fixture(t, () => {
    video.parentNode.insertAdjacentHTML('beforeend', '<div class="player-subs"><div class="sub-line sub-en">First line.</div></div>');
  });
  await page.evaluate(() => receive({ action: 'transcript' }));
  const panel = page.locator('.transcript');
  await panel.getByText(/History only/).waitFor();
  await page.evaluate(() => { tick(2); document.querySelector('.sub-en').textContent = 'Second line.'; });
  await panel.locator('[aria-current] .transcript-token', { hasText: 'Second' }).waitFor();
  assert.equal(await panel.locator('.transcript-row').count(), 2);
  assert.equal(await page.evaluate(() => requests.some(r => r.action === 'lookup')), false);
  await page.keyboard.press('Escape'); assert.equal(await panel.count(), 0);
});
