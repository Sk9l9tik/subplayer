const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}

async function openDomCaptionExport(page, captionText = 'how they do stuff. They have like four different', updates = []) {
  await page.setContent(`<style>body{margin:0}.screen-player{position:relative;width:640px;height:360px}video{width:100%;height:100%}.player-subs{position:absolute;bottom:20px}.sub-line{color:white}</style><section class="screen-player"><video></video><div class="player-subs"><div class="sub-line sub-en">${captionText}</div></div></section>`);
  await page.evaluate(() => {
    const video = document.querySelector('video');
    let currentTime = 3;
    Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; } });
    Object.defineProperty(video, 'duration', { configurable: true, get: () => 12 });
    video.pause = () => {};
    video.play = () => Promise.resolve();
    window.requests = [];
    window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
      window.requests.push(request);
      return request.action === 'lookup' ? { ok: true, result: { sentenceTranslation: 'Исходный перевод' } } : { ok: true };
    } } };
  });
  for (const path of ['extension/subtitles.js', 'extension/captions.js', 'extension/appearance.js', 'extension/content.js']) await page.addScriptTag({ path });
  for (const update of updates) {
    await page.evaluate(({ time, text }) => {
      document.querySelector('video').currentTime = time;
      document.querySelector('.sub-line').textContent = text;
    }, update);
    await page.locator('.caption').filter({ hasText: update.text }).waitFor();
  }
  await page.getByRole('button', { name: 'stuff.', exact: true }).waitFor();
  await page.locator('video').evaluate(video => { if (video.textTracks.length !== 0) throw new Error('fixture unexpectedly has native subtitle tracks'); });
  await page.getByRole('button', { name: 'stuff.', exact: true }).click();
  await page.getByRole('button', { name: '+ Anki', exact: true }).click();
  return page.getByRole('dialog', { name: 'Anki Export', exact: true });
}

test('live DOM captions show sentence text, update on pointer range changes, and fit compact export', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    const panel = await openDomCaptionExport(page);

    assert.ok(await panel.evaluate(node => node.getBoundingClientRect().width <= 480), 'export dialog stays narrow on desktop');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'how they do stuff.');
    const markers = panel.locator('.audio-marker');
    await markers.first().waitFor();
    const markerTexts = await markers.evaluateAll(nodes => nodes.map(node => node.title));
    assert.ok(markerTexts.includes('how they do stuff.'), 'timeline must show the selected sentence text');
    assert.ok(markerTexts.includes('They have like four different'), 'timeline must show the adjacent live-caption fragment');
    assert.ok(await markers.first().isVisible(), 'sentence labels must be visible below the timeline');

    const range = panel.locator('.audio-range');
    const end = panel.getByLabel('Audio end');
    const geometry = await end.evaluate(input => {
      const rect = input.parentElement.getBoundingClientRect();
      const min = Number(input.min), max = Number(input.max), value = Number(input.value);
      const x = value => rect.left + 10 + (value - min) / (max - min) * (rect.width - 20);
      return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, min, max, value, currentX: x(value), targetX: x(max) };
    });
    assert.ok(geometry.max > geometry.value, 'fixture needs a later sentence boundary in the range');
    const y = geometry.rect.y + geometry.rect.height / 2;
    await page.mouse.move(geometry.currentX, y);
    await page.mouse.down();
    await page.mouse.move(geometry.targetX, y, { steps: 8 });
    await page.mouse.up();

    assert.equal(await end.evaluate(input => input.getBoundingClientRect().height), geometry.rect.height, 'visible slider thumb should share the track hit area');
    assert.ok(Number(await end.inputValue()) > geometry.value, 'real pointer drag must move the audio end handle');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'how they do stuff. They have like four different');
    assert.ok(await range.isVisible());
    const layout = await panel.evaluate(node => ({ columns: getComputedStyle(node).gridTemplateColumns, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight }));
    assert.equal(layout.columns.split(' ').length, 1, 'export fields should use a single vertical column');
    assert.ok(layout.scrollWidth <= layout.clientWidth, 'vertical export panel should not overflow horizontally');
    assert.ok(layout.scrollHeight <= layout.clientHeight, `vertical export panel should fit at 800x650: ${JSON.stringify(layout)}`);
    await page.setViewportSize({ width: 360, height: 650 });
    await page.waitForFunction(node => {
      const box = node.getBoundingClientRect();
      return box.x >= 12 && box.right <= 348;
    }, await panel.elementHandle());
    const narrow = await panel.evaluate(node => ({ box: node.getBoundingClientRect().toJSON(), width: node.scrollWidth, clientWidth: node.clientWidth }));
    assert.ok(narrow.box.x >= 12 && narrow.box.right <= 348, 'export dialog fits the narrow viewport');
    assert.ok(narrow.width <= narrow.clientWidth, 'export dialog has no horizontal overflow');

    const singleSentencePage = await browser.newPage({ viewport: { width: 1024, height: 900 } });
    const singleSentencePanel = await openDomCaptionExport(singleSentencePage, 'This is the selected sentence with stuff.');
    const singleEnd = singleSentencePanel.getByLabel('Audio end');
    const singleBefore = Number(await singleEnd.inputValue());
    const singleGeometry = await singleEnd.evaluate(input => {
      const rect = input.parentElement.getBoundingClientRect();
      const min = Number(input.min), max = Number(input.max);
      const start = Number(input.parentElement.querySelector('.audio-range-start').value), end = Number(input.value);
      const x = value => rect.left + 10 + (value - min) / (max - min) * (rect.width - 20);
      return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, min, max,
        currentX: x(end), targetX: x(start + .6 * (end - start)), startX: x(start), startTargetX: x(start + .3 * (end - start)) };
    });
    assert.ok(singleGeometry.max > singleGeometry.min);
    const singleY = singleGeometry.rect.y + singleGeometry.rect.height / 2;
    await singleSentencePage.mouse.move(singleGeometry.currentX, singleY);
    await singleSentencePage.mouse.down();
    await singleSentencePage.mouse.move(singleGeometry.targetX, singleY, { steps: 8 });
    await singleSentencePage.mouse.up();
    assert.ok(Number(await singleEnd.inputValue()) < singleBefore, 'Audio end must move inward within a single sentence');
    assert.equal(await singleSentencePanel.locator('[name=sentence]').inputValue(), 'This is the selected sentence with stuff.');
    const singleStart = singleSentencePanel.getByLabel('Audio start');
    const startBefore = Number(await singleStart.inputValue());
    await singleSentencePage.mouse.move(singleGeometry.startX, singleY);
    await singleSentencePage.mouse.down();
    await singleSentencePage.mouse.move(singleGeometry.startTargetX, singleY, { steps: 8 });
    await singleSentencePage.mouse.up();
    assert.ok(Number(await singleStart.inputValue()) > startBefore, 'Audio start must move inward within a single sentence');
    assert.ok(Number(await singleStart.inputValue()) < Number(await singleEnd.inputValue()), 'dragged endpoints stay ordered');
    assert.equal(await singleSentencePanel.locator('[name=sentence]').inputValue(), 'This is the selected sentence with stuff.');
    await singleEnd.press('ArrowLeft');
  } finally { await browser.close(); }
});

test('live rolling DOM caption history exports shared words once with a bounded clicked-word range', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    const panel = await openDomCaptionExport(page, 'We need to', [
      { time: 4, text: 'need to get' }, { time: 5, text: 'to get stuff.' }
    ]);
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'We need to get stuff.');
    const text = 'to get stuff.';
    const wordTime = 5 + (text.indexOf('stuff') + 'stuff'.length / 2) / text.length * 2;
    assert.ok(Math.abs(Number(await panel.getByLabel('Audio start').inputValue()) - (wordTime - 2.5)) < 1e-9);
    assert.equal(Number(await panel.getByLabel('Audio end').inputValue()), 7);
    await panel.getByRole('button', { name: 'Zoom out', exact: true }).click();
    assert.equal(await panel.locator('.audio-marker').count(), 1);
    assert.match(await panel.locator('.audio-note').textContent(), /Estimated timing/);
  } finally { await browser.close(); }
});

test('long cumulative DOM caption history exports one sentence and one start marker', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    const sentence = 'They have like four different privilege modes and it is all stuff.';
    const panel = await openDomCaptionExport(page, 'They have like four different', [
      { time: 4, text: 'They have like four different privilege modes' },
      { time: 5, text: 'They have like four different privilege modes and' },
      { time: 6, text: 'They have like four different privilege modes and it is' },
      { time: 7, text: 'They have like four different privilege modes and it is all' },
      { time: 8, text: sentence }
    ]);
    assert.equal(await panel.locator('[name=sentence]').inputValue(), sentence);
    const wordTime = 8 + (sentence.indexOf('stuff') + 'stuff'.length / 2) / sentence.length * 2;
    assert.ok(Math.abs(Number(await panel.getByLabel('Audio start').inputValue()) - (wordTime - 2.5)) < 1e-9);
    assert.equal(Number(await panel.getByLabel('Audio end').inputValue()), 10);
    await panel.getByRole('button', { name: 'Zoom out', exact: true }).click();
    assert.equal(await panel.locator('.audio-marker').count(), 1);
    assert.equal(await panel.locator('.audio-marker').getAttribute('title'), sentence);
  } finally { await browser.close(); }
});

test('vertical export starts compact and preserves collapsed secondary fields in export', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    const panel = await openDomCaptionExport(page, 'This sentence contains stuff.');
    const details = panel.locator('details'), summary = details.locator('summary');
    assert.equal(await details.evaluate(node => node.open), false);
    for (const name of ['word', 'translation', 'sentence', 'sentenceTranslation']) assert.ok(await panel.locator(`[name=${name}]`).isVisible());
    assert.equal(await panel.locator('[name=definition]').isVisible(), false);
    const fits = () => panel.evaluate(node => node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth);
    assert.ok(await fits(), 'collapsed form fits at 800x650');
    await summary.focus(); await summary.press('Enter');
    assert.equal(await details.evaluate(node => node.open), true);
    for (const [name, value] of Object.entries({ definition: 'Edited definition', source: 'Edited source', url: 'https://example.com/video', tags: 'video, compact' })) await panel.locator(`[name=${name}]`).fill(value);
    await summary.focus(); await summary.press('Enter');
    assert.equal(await details.evaluate(node => node.open), false);
    assert.ok(await fits(), 'collapsing edited fields restores compact form');
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(request => request.action === 'export'));
    const exported = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    assert.equal(exported.definition, 'Edited definition');
    assert.equal(exported.source, 'Edited source');
    assert.equal(exported.url, 'https://example.com/video');
    assert.deepEqual(exported.tags, ['video', 'compact']);
    assert.equal(exported.sentence, 'This sentence contains stuff.');
  } finally { await browser.close(); }
});

test('free audio endpoints in subtitle gaps support keyboard navigation and cannot cross', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const original = await openDomCaptionExport(page);
    await original.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'gaps.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:04,000\nSelected sentence.\n\n2\n00:00:08,000 --> 00:00:10,000\nAfter.\n') });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    const start = panel.getByLabel('Audio start'), end = panel.getByLabel('Audio end');
    const set = (input, value) => input.evaluate((node, value) => { node.value = String(value); node.dispatchEvent(new Event('input', { bubbles: true })); }, value);
    await set(end, 6);
    assert.equal(await end.inputValue(), '6');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Selected sentence.');
    await end.press('End');
    assert.equal(await end.inputValue(), '10');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Selected sentence. After.');
    await set(start, 6);
    assert.equal(await start.inputValue(), '6');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'After.');
    await start.press('Home');
    assert.equal(await start.inputValue(), '2');
    await set(start, 10);
    assert.ok(Number(await start.inputValue()) < Number(await end.inputValue()), 'start cannot cross end');
    await set(end, 2);
    assert.ok(Number(await start.inputValue()) < Number(await end.inputValue()), 'end cannot cross start');
    assert.deepEqual(errors, [], 'gap navigation must not throw in the page');
  } finally { await browser.close(); }
});
