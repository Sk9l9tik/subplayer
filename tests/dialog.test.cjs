const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');

test('OpenRouter retry replaces only sentence translation, retains alternatives and reaches Anki export', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      window.requests = []; window.retryResolvers = [];
      const video = document.querySelector('video'); video.pause = () => {}; video.play = () => Promise.resolve();
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage(request) {
        window.requests.push(request);
        if (request.action === 'retranslate') return new Promise(resolve => window.retryResolvers.push(resolve));
        return Promise.resolve({ ok: true, result: { definition: 'local definition', translation: 'слово', translationSource: 'Yandex',
          sentenceTranslation: 'Первый перевод слова.', alignedSentence: 'слова', components: [{ part: 'foundation', meaning: 'a base' }] } });
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'retry.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nSelected word.\n') });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    const retry = card.getByRole('button', { name: 'Translate again', exact: true });
    await card.getByText('Первый перевод слова.', { exact: true }).waitFor();
    for (const width of [800, 360]) {
      await page.setViewportSize({ width, height: 650 });
      const source = card.locator('.section-title .badge', { hasText: 'Yandex' });
      assert.ok(await source.evaluate(node => node.offsetWidth < node.parentElement.offsetWidth / 2));
      for (const text of ['Первый перевод слова.', 'Длинный перевод контекста, который занимает несколько строк и оставляет кнопку повторного перевода справа в самом низу.']) {
        await card.locator('.sentence-translation').evaluate((node, text) => { node.textContent = text; }, text);
        const layout = await card.evaluate(node => {
          const row = node.querySelector('.sentence-translation-row'), text = row.querySelector('.sentence-translation'), button = row.querySelector('button');
          return { row: row.getBoundingClientRect().toJSON(), text: text.getBoundingClientRect().toJSON(), button: button.getBoundingClientRect().toJSON(), clientWidth: node.clientWidth, scrollWidth: node.scrollWidth };
        });
        assert.ok(Math.abs(layout.button.right - layout.row.right) < 1, 'retry button stays at the right edge');
        assert.ok(Math.abs(layout.button.bottom - layout.row.bottom) < 1, 'retry button stays at the bottom edge, including multiline translations');
        assert.ok(layout.text.right <= layout.button.left - 7, 'translation does not overlap the retry button');
        assert.ok(layout.scrollWidth <= layout.clientWidth, 'retry row does not cause horizontal scrolling');
      }
    }
    await page.setViewportSize({ width: 800, height: 650 });
    await card.locator('.sentence-translation').evaluate(node => { node.textContent = 'Первый перевод слова.'; });
    await retry.click();
    assert.equal(await retry.isDisabled(), true);
    await page.evaluate(() => window.retryResolvers[0]({ ok: true, result: { sentenceTranslation: 'Другой вариант слова.', alignedSentence: 'слова' } }));
    await card.getByText('Другой вариант слова.', { exact: true }).waitFor();
    assert.equal(await card.locator('.sentence-translation mark').textContent(), 'слова');
    assert.equal(await card.locator('.definition').textContent(), 'local definition');
    assert.equal(await card.locator('.translation').textContent(), 'слово');
    assert.equal(await card.locator('.component-part').textContent(), 'foundation');
    const first = await page.evaluate(() => window.requests.find(request => request.action === 'retranslate'));
    assert.deepEqual(first.previousTranslations, ['Первый перевод слова.']);
    await retry.click();
    await page.evaluate(() => window.retryResolvers[1]({ ok: false, error: 'OpenRouter unavailable' }));
    await card.getByText('OpenRouter unavailable', { exact: true }).waitFor();
    assert.equal(await card.locator('.sentence-translation').textContent(), 'Другой вариант слова.');
    await retry.click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await page.evaluate(() => window.retryResolvers[2]({ ok: true, result: { sentenceTranslation: 'Последний вариант слова.', alignedSentence: 'слова' } }));
    await page.waitForFunction(input => input.value === 'Последний вариант слова.', await panel.locator('[name=sentenceTranslation]').elementHandle());
    assert.equal(await panel.locator('[name=translation]').inputValue(), 'слово');
    await panel.locator('summary').click();
    assert.equal(await panel.locator('[name=definition]').inputValue(), 'local definition');
  } finally { await browser.close(); }
});

test('a preview selection survives lookup, on-demand analysis, returning to the first translation and Anki', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 650 } });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(() => {
      window.requests = [];
      const local = { lemma: 'go', inflection: 'past', translation: 'идти', senses: [{ translations: ['идти', 'ехать'] }] };
      window.browser = { storage: { local: { get: async () => ({ enghelperSettings: { showAnalysis: true } }) }, onChanged: { addListener() {} } }, runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request);
        switch (request.action) {
          case 'lookupPreview': return { ok: true, result: local };
          case 'lookup': return new Promise(resolve => { window.finishLookup = () => resolve({ ok: true, result: { ...local, sentenceTranslation: 'Мы поехали домой.', alignedSentence: 'поехали' } }); });
          case 'retranslate': return { ok: true, result: { sentenceTranslation: 'Мы отправились домой.', alignedSentence: 'отправились' } };
          case 'explainContext': return { ok: true, result: { explanation: 'Здесь — движение домой.', lemma: 'go', inflection: 'прошедшее время' } };
          case 'explainGrammar': return { ok: true, result: { grammar: 'Past Simple <img src=x>' } };
          default: return { ok: true };
        }
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'analysis.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nWe went home.\n') });
    await page.getByRole('button', { name: 'went', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Dictionary' });
    const choice = card.getByRole('button', { name: 'ехать' });
    await choice.click();
    await page.evaluate(() => window.finishLookup());
    await card.locator('.inflection').waitFor();
    assert.equal(await card.locator('.morphology').count(), 0);
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => requests.some(r => r.action.startsWith('explain'))), false);
    await card.getByRole('button', { name: 'Explain meaning' }).click();
    await card.getByText(/Здесь — движение домой/).waitFor();
    assert.equal(await choice.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(41, 75, 99)');
    assert.equal(await card.getByRole('button', { name: 'Explain meaning' }).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 239, 0)');
    assert.equal(await card.locator('.analysis-output').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(41, 41, 41)');
    await card.getByRole('button', { name: 'Grammar' }).click();
    await card.getByText(/Past Simple <img/).waitFor();
    assert.equal(await card.getByText(/Здесь — движение домой/).count(), 0);
    await card.getByRole('button', { name: 'Explain meaning' }).click();
    await card.getByText(/Здесь — движение домой/).waitFor();
    assert.equal(await card.locator('img').count(), 0);
    assert.deepEqual(await page.evaluate(() => requests.filter(r => r.action.startsWith('explain')).map(r => [r.word, r.sentence])), [['went', 'We went home.'], ['went', 'We went home.']]);
    await card.getByRole('button', { name: 'Translate again' }).click();
    await card.getByText('отправились', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Previous translation' }).click();
    const mark = card.locator('.sentence-translation mark');
    assert.equal(await mark.textContent(), 'поехали');
    for (const highlight of [card.locator('.context mark'), mark]) {
      assert.equal(await highlight.evaluate(el => getComputedStyle(el).color), 'rgb(229, 193, 0)');
      assert.equal(await highlight.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    }
    await card.getByRole('button', { name: '+ Anki' }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export' });
    assert.equal(await panel.locator('[name=translation]').inputValue(), 'ехать');
    assert.equal(await panel.locator('[name=sentenceTranslation]').inputValue(), 'Мы поехали домой.');
  } finally { await browser.close(); }
});

test('secondary subtitle row uses its independent live appearance settings', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.pause = () => {}; video.play = () => Promise.resolve();
      const track = (language, text, mode) => {
        const cue = { text };
        return Object.assign(new EventTarget(), { kind: 'subtitles', language, mode, cues: [cue], activeCues: [cue] });
      };
      const tracks = Object.assign(new EventTarget(), { 0: track('en', 'Primary caption', 'showing'), 1: track('es', 'Secondary caption', 'disabled'), length: 2 });
      Object.defineProperty(video, 'textTracks', { value: tracks });
      let saved = { subtitleAppearance: {
        color: '#ff0000', size: 30, secondaryLanguage: 'es', secondaryAppearance: { color: '#00ff00', size: 16 }
      }, subtitleAppearanceSites: {} };
      window.appearanceChanged = null;
      window.browser = {
        storage: {
          local: { get: async () => saved },
          onChanged: { addListener(callback) { window.appearanceChanged = (changes) => { saved = { ...saved, ...Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.newValue])) }; callback(changes, 'local'); }; } }
        },
        runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true }) }
      };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.waitForFunction(() => window.appearanceChanged);
    const rowStyles = () => page.evaluate(() => {
      const parent = document.querySelector('video')?.parentElement;
      const shadow = parent && Array.from(parent.children).map(child => child.shadowRoot).find(Boolean);
      return Array.from(shadow?.querySelectorAll('.caption-row') || []).map(row => ({
        color: getComputedStyle(row).color, size: getComputedStyle(row).fontSize
      }));
    });
    await page.waitForFunction(() => {
      const parent = document.querySelector('video')?.parentElement;
      const shadow = parent && Array.from(parent.children).map(child => child.shadowRoot).find(Boolean);
      return shadow?.querySelectorAll('.caption-row').length === 2;
    });
    assert.deepEqual(await rowStyles(), [
      { color: 'rgb(255, 0, 0)', size: '30px' }, { color: 'rgb(0, 255, 0)', size: '16px' }
    ]);
    await page.evaluate(() => window.appearanceChanged({ subtitleAppearance: { newValue: {
      color: '#ff0000', size: 30, secondaryLanguage: 'off', secondaryAppearance: { color: '#00ff00', size: 16 }
    } } }));
    await page.waitForFunction(() => {
      const parent = document.querySelector('video')?.parentElement;
      const shadow = parent && Array.from(parent.children).map(child => child.shadowRoot).find(Boolean);
      return shadow?.querySelectorAll('.caption-row').length === 1;
    });
    await page.evaluate(() => window.appearanceChanged({ subtitleAppearance: { newValue: {
      color: '#ff0000', size: 30, secondaryLanguage: 'es', secondaryAppearance: { color: '#0000ff', size: 18 }
    } } }));
    await page.waitForFunction(() => {
      const parent = document.querySelector('video')?.parentElement;
      const shadow = parent && Array.from(parent.children).map(child => child.shadowRoot).find(Boolean);
      return shadow?.querySelectorAll('.caption-row').length === 2;
    });
    assert.deepEqual(await rowStyles(), [
      { color: 'rgb(255, 0, 0)', size: '30px' }, { color: 'rgb(0, 0, 255)', size: '18px' }
    ]);
  } finally { await browser.close(); }
});

test('dictionary outside dismissal, lookup races, manual export, keyboard focus and screenshot failure', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<title>Fixture video title</title><video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      window.requests = []; window.resolvers = [];
      window.pauseCalls = 0; window.playCalls = 0;
      const video = document.querySelector('video');
      video.pause = () => { window.pauseCalls++; }; video.play = () => { window.playCalls++; return Promise.resolve(); };
      window.browser = { runtime: {
        onMessage: { addListener(fn) { window.extensionMessage = fn; } },
        sendMessage(request) {
          window.requests.push(request);
          if (request.action === 'lookupPreview') return Promise.resolve({ ok: true, result: { definition: 'Local definition', translation: 'Быстрый перевод', components: [{ part: 'ste', meaning: 'succeed' }, { part: 'ad', meaning: 'after' }] } });
          return request.action === 'lookup' ? new Promise(resolve => window.resolvers.push(resolve)) : Promise.resolve({ ok: true });
        }
      } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'fixture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nFirst second\n') });
    await page.getByRole('button', { name: 'First', exact: true }).click();
    const dictionary = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await dictionary.waitFor();
    await dictionary.getByText('Быстрый перевод', { exact: true }).waitFor();
    assert.equal(await dictionary.getByText('Local definition', { exact: true }).count(), 1, 'local dictionary information appears before remote lookup completes');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await dictionary.getByRole('button', { name: 'Close', exact: true }).evaluate(node => node.getRootNode().activeElement === node), true);
    assert.equal(await dictionary.getByRole('button', { name: /Find all:/ }).count(), 0);
    await page.keyboard.press('Tab');
    assert.equal(await dictionary.getByRole('button', { name: 'Быстрый перевод', exact: true }).evaluate(node => node.getRootNode().activeElement === node), true);
    await page.keyboard.press('Tab');
    assert.equal(await dictionary.getByRole('button', { name: 'Speak', exact: true }).count(), 0);
    assert.equal(await dictionary.getByRole('button', { name: '+ Anki', exact: true }).evaluate(node => node.getRootNode().activeElement === node), true, 'Tab wraps to the first popup control');
    await dictionary.getByRole('heading', { name: 'Dictionary', exact: true }).click();
    assert.equal(await dictionary.count(), 1, 'inside clicks must not dismiss the dictionary');
    await page.mouse.click(760, 600);
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => window.playCalls), 0, 'outside dismissal must not resume playback');
    await page.getByRole('button', { name: 'second', exact: true }).click();
    await page.evaluate(() => window.resolvers[0]({ ok: true, result: { definition: 'Stale definition', translation: 'old' } }));
    assert.equal(await page.getByText('Stale definition', { exact: true }).count(), 0);
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await panel.waitFor();
    assert.equal(await panel.locator('[name=word]').inputValue(), 'second');
    assert.equal(await panel.locator('input[type=checkbox]').isChecked(), true, 'screenshots are attached by default');
    assert.equal(await panel.locator('[name=source]').inputValue(), 'Fixture video title · 00:00:00');
    await panel.locator('summary').click();
    await panel.locator('[name=definition]').fill('My manual definition');
    assert.equal(await panel.count(), 1, 'inside clicks keep export open');
    assert.equal(await panel.locator('[name=definition]').inputValue(), 'My manual definition');
    assert.equal(await panel.locator('[name=word]').inputValue(), 'second');
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'lookup').length), 2);
    await page.evaluate(() => window.resolvers[1]({ ok: true, result: { definition: 'Late definition', translation: 'late' } }));
    assert.equal(await panel.locator('[name=definition]').inputValue(), 'My manual definition');
    assert.equal(await panel.locator('[name=translation]').inputValue(), 'late', 'late lookup fills untouched fields without overwriting edits');
    await panel.locator('[name=sentence]').fill('Line one');
    await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('Line two');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Line one\nLine two');
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export').length), 0);
    await panel.locator('input[type=checkbox]').check();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await panel.getByText('Screenshot unavailable; export was not sent', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export').length), 0);
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(request => request.action === 'export'));
    const request = await page.evaluate(() => window.requests.find(request => request.action === 'export'));
    assert.equal(request.definition, 'My manual definition');
    assert.equal(request.word, 'second');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => window.pauseCalls), 2);
    assert.equal(await page.evaluate(() => window.playCalls), 0, 'closing dictionary/export must not restart playback');
    await page.getByRole('button', { name: 'First', exact: true }).click();
    const componentsDialog = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await componentsDialog.waitFor();
    await page.evaluate(() => window.resolvers[2]({ ok: true, result: { components: [{ part: 'foundation', meaning: 'The position or function of someone or something as taken on by a successor' }, { part: '-al', meaning: 'a suffix' }] } }));
    const componentCards = componentsDialog.locator('.component');
    await componentCards.nth(1).waitFor();
    const rows = await componentCards.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
    assert.ok(rows[1] > rows[0], 'components should be stacked vertically');
    for (const row of await componentCards.evaluateAll(nodes => nodes.map(node => {
      const part = node.querySelector('.component-part').getBoundingClientRect();
      const meaning = node.querySelector('.component-meaning').getBoundingClientRect();
      return { partCenter: (part.top + part.bottom) / 2, meaningCenter: (meaning.top + meaning.bottom) / 2 };
    }))) assert.ok(Math.abs(row.partCenter - row.meaningCenter) < 1, 'component text is vertically centered even with multiline meanings');
    await page.setViewportSize({ width: 320, height: 650 });
    const componentLayout = await componentsDialog.evaluate(node => {
      const part = node.querySelector('.component-part');
      return { scroll: node.scrollWidth > node.clientWidth, whiteSpace: getComputedStyle(part).whiteSpace,
        height: part.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(part).lineHeight) };
    });
    assert.equal(componentLayout.scroll, false);
    assert.equal(componentLayout.whiteSpace, 'nowrap');
    assert.ok(componentLayout.height <= componentLayout.lineHeight + 1);
  } finally { await browser.close(); }
});


test('default screenshot export produces a cropped JPEG with sentence text and selected-word underline', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      Object.defineProperties(video, { videoWidth: { value: 640 }, videoHeight: { value: 360 } });
      video.pause = () => {};
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (!(source instanceof HTMLVideoElement)) return drawImage.call(this, source, ...args);
        this.fillStyle = '#194fc8'; this.fillRect(0, 0, this.canvas.width, this.canvas.height);
      };
      window.requests = [];
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request); return { ok: true, result: {} };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'picture.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nSelected sentence.\n') });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(await panel.locator('input[type=checkbox]').isChecked(), true);
    await panel.locator('[name=word]').fill('Selected sentence');
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.requests.some(request => request.action === 'export'));
    const picture = await page.evaluate(async () => {
      const request = window.requests.find(request => request.action === 'export');
      const image = new Image(); image.src = 'data:image/jpeg;base64,' + request.picture; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let white = 0, yellow = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 180 && pixels[i + 1] > 180 && pixels[i + 2] > 180) white++;
        if (pixels[i] > 170 && pixels[i + 1] > 140 && pixels[i + 2] < 140) yellow++;
      }
      return { width: image.width, height: image.height, white, yellow };
    });
    assert.equal(picture.width, 640);
    assert.ok(picture.height > 0 && picture.height < 360, 'screenshot stays cropped to the subtitle region rather than the full frame');
    assert.ok(picture.white > 100, 'sentence text must be included in the encoded image');
    assert.ok(picture.yellow > 20, 'selected-word underline must be included in the encoded image');
  } finally { await browser.close(); }
});


async function checkTranslationFont(card) {
  const [context, ...translations] = await card.evaluate(node => {
    const font = element => {
      const { fontFamily, fontSize, fontWeight, fontStyle, lineHeight, color } = getComputedStyle(element);
      return { fontFamily, fontSize, fontWeight, fontStyle, lineHeight, color };
    };
    return [node.querySelector('.context'), ...node.querySelectorAll('.translation, .sense-translation')].map(font);
  });
  assert.equal(context.fontWeight, '400');
  for (const translation of translations) assert.deepEqual(translation, context);
}

test('dictionary card renders available metadata and omits absent optional details', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      let lookupCalls = 0;
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        if (request.action !== 'lookup') return { ok: true };
        if (lookupCalls++) return { ok: true, result: { definition: 'Acknowledge.', translation: 'признавать' } };
        return { ok: true, result: {
          word: 'acknowledge', definition: 'accept that something is true', translation: 'признавать',
          sentenceTranslation: 'Сандвейв подтверждает это.', ipa: '/əkˈnɒl.ɪdʒ/', level: 'B1', pos: 'verb',
          inflection: '3rd person singular', example: 'The government acknowledged the need for more money.',
          synonyms: ['recognize', 'admit'], forms: ['acknowledge', 'acknowledged'], labels: ['transitive'],
          components: [{ part: 'knowledge', meaning: 'what is known' }],
          translations: ['подтверждать'], glosses: ['to accept as true']
        } };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'card.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nSoundwave acknowledges. Pursue her.\n') });
    await page.getByRole('button', { name: 'Soundwave', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await card.waitFor();
    assert.match(await card.locator('.badges').textContent(), /B1.*\/əkˈnɒl\.ɪdʒ\/.*Verb.*3rd person singular.*Transitive/);
    assert.equal(await card.locator('.definition').textContent(), 'accept that something is true');
    assert.equal(await card.locator('.example').textContent(), 'The government acknowledged the need for more money.');
    assert.match(await card.locator('.synonyms').textContent(), /recognize, admit/);
    assert.equal(await card.locator('.forms').count(), 0, 'EngHelper shows inflection in a chip, not a separate forms row');
    assert.equal(await card.locator('.component-part').textContent(), 'knowledge');
    assert.equal(await card.locator('.component-meaning').textContent(), 'what is known');
    assert.equal(await card.locator('.translation').evaluate(node => node.firstChild.textContent), 'признавать\nподтверждать');
    assert.equal(await card.locator('.translation').textContent(), 'признавать\nподтверждать', 'English glosses stay out of Translations');
    assert.equal(await card.locator('.sense-definition').count(), 0);
    for (const width of [800, 360]) {
      await page.setViewportSize({ width, height: 650 });
      const layout = await card.evaluate(node => {
        const translation = node.querySelector('.translation'), example = node.querySelector('.example');
        return { translation: translation.getBoundingClientRect().toJSON(), example: example.getBoundingClientRect().toJSON(),
          mainDefinition: node.querySelector('.definition').getBoundingClientRect().toJSON(),
          synonyms: node.querySelector('.synonyms').getBoundingClientRect().toJSON(),
          overflow: node.scrollWidth > node.clientWidth };
      });
      await checkTranslationFont(card);
      assert.ok(layout.mainDefinition.bottom <= layout.example.top, 'Simple English usage follows its definition like EngHelper');
      assert.ok(layout.example.bottom <= layout.synonyms.top, 'definition and example precede synonyms and Translations');
      assert.ok(layout.synonyms.bottom <= layout.translation.top);
      assert.equal(layout.overflow, false);
    }
    await page.setViewportSize({ width: 800, height: 650 });
    assert.equal(await card.locator('.sentence-translation').textContent(), 'Сандвейв подтверждает это.');
    assert.deepEqual(await card.locator('.hero button, .sentence-translation-row button:visible, .analysis-actions button').allTextContents(), ['+ Anki', '×', '↻']);
    assert.deepEqual(await card.locator('.hero .anki').evaluate(button => {
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, border: style.borderTopColor, color: style.color, weight: style.fontWeight };
    }), { background: 'rgb(57, 57, 63)', border: 'rgb(80, 80, 87)', color: 'rgb(233, 233, 237)', weight: '400' });
    assert.deepEqual(await card.evaluate(node => {
      const style = getComputedStyle(node);
      return { width: node.getBoundingClientRect().width, padding: style.padding, gap: style.gap,
        background: style.backgroundColor, definition: getComputedStyle(node.querySelector('.definition')).fontSize,
        word: getComputedStyle(node.querySelector('.term')).fontSize, level: getComputedStyle(node.querySelector('.level')).backgroundColor,
        example: getComputedStyle(node.querySelector('.example')).fontStyle,
        translation: getComputedStyle(node.querySelector('.sentence-translation')).fontStyle };
    }), { width: 460, padding: '10px 14px 12px', gap: '6px', background: 'rgba(28, 28, 28, 0.96)',
      definition: '16px', word: '27px', level: 'rgb(59, 120, 196)', example: 'normal', translation: 'normal' });
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Soundwave', exact: true }).click();
    const minimalCard = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    assert.equal(await minimalCard.locator('.example').textContent(), '');
    assert.equal(await minimalCard.locator('.synonyms').textContent(), '');
    for (const selector of ['.example', '.synonyms', '.components', '.badges', '.sentence-translation']) {
      assert.equal(await minimalCard.locator(selector).isVisible(), false, selector + ' must not leave an empty row');
    }
  } finally { await browser.close(); }
});

test('dictionary popup omits pronunciation and never loads it from preview or final lookup', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 650 } });
    const url = 'https://upload.wikimedia.org/wikipedia/commons/a/a1/En-us-first.mp3';
    let audioRequests = 0;
    await page.route(url, route => { audioRequests++; return route.abort(); });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(url => {
      window.audioCreations = 0;
      window.Audio = function () { window.audioCreations++; };
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage(request) {
        if (request.action === 'lookup') return new Promise(resolve => { window.resolveLookup = resolve; });
        return Promise.resolve({ ok: true, result: { definition: 'Preview definition', example: '<img src=x onerror=alert(1)> Example.', audioUrl: url } });
      } } };
    }, url);
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'pronunciation.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nFirst second\n') });
    await page.getByRole('button', { name: 'First', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await card.getByText('Preview definition', { exact: true }).waitFor();
    assert.equal(await card.locator('img').count(), 0, 'dictionary example remains plain text');
    for (const final of [false, true]) {
      if (final) {
        await page.evaluate(url => window.resolveLookup({ ok: true, result: { definition: 'Final definition', translation: 'первый', audioUrl: url } }), url);
        await card.getByText('Final definition', { exact: true }).waitFor();
      }
      assert.equal(await card.getByRole('button', { name: 'Speak', exact: true }).count(), 0);
      assert.equal(await card.locator('.speak,audio').count(), 0);
      assert.equal(await page.evaluate(() => window.audioCreations), 0);
      assert.equal(audioRequests, 0, 'pronunciation must not be requested even when dictionary data contains audioUrl');
    }
    assert.deepEqual(await card.locator('.hero button, .sentence-translation-row button:visible, .analysis-actions button').allTextContents(), ['+ Anki', '×', '↻']);
    assert.equal(await card.evaluate(node => node.scrollWidth > node.clientWidth), false);
  } finally { await browser.close(); }
});

test('Translations excludes English-only senses and retains safe primary translation without duplication', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 650 } });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(() => {
      window.translatedSense = false;
      window.primaryTranslation = 'двигаться';
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {
        translation: window.primaryTranslation, pos: 'verb', example: 'We move through space.',
        senses: window.translatedSense ? [{ translations: ['двигаться'], pos: 'verb' }] : [
          { definition: 'To move through space (especially to or through a place).', translations: [], pos: 'verb' },
          { definition: 'To move or travel through time.', translations: [], pos: 'verb' }
        ]
      } }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'translations.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nMove through space.\n') });
    for (const translated of [false, true]) {
      await page.evaluate(value => { window.translatedSense = value; }, translated);
      await page.getByRole('button', { name: 'Move', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
      await card.getByText('We move through space.', { exact: true }).waitFor();
      assert.deepEqual(await card.locator('.sense-translation').allTextContents(), ['двигаться']);
      assert.equal(await card.locator('.sense-definition').count(), 0);
      assert.equal(await card.locator('.translation').textContent(), 'двигаться');
      assert.equal(await card.locator('.example').evaluate(node => node.previousElementSibling.className), 'definition', 'example stays in Dictionary even without a definition');
      assert.equal(await card.locator('.sense').first().textContent(), 'двигаться');
      const layout = await card.evaluate(node => {
        const primary = node.querySelector('.sense-translation'), example = node.querySelector('.example');
        return { primary: primary.getBoundingClientRect().toJSON(), example: example.getBoundingClientRect().toJSON(),

          overflow: node.scrollWidth > node.clientWidth };
      });
      assert.ok(layout.example.bottom <= layout.primary.top);
      await checkTranslationFont(card);
      assert.equal(layout.overflow, false);
      await card.getByRole('button', { name: 'Close', exact: true }).click();
    }
    const unsafeText = '<img src=x onerror="window.primaryInjected=true">двигаться';
    await page.evaluate(value => { window.primaryTranslation = value; window.translatedSense = false; }, unsafeText);
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
    await card.getByText('We move through space.', { exact: true }).waitFor();
    assert.equal(await card.locator('.sense-translation').textContent(), unsafeText);
    assert.equal(await card.locator('img,script').count(), 0, 'primary translation must remain plain text');
    assert.equal(await page.evaluate(() => window.primaryInjected), undefined);
  } finally { await browser.close(); }
});

test('dictionary translations remain separate from the context-specific aligned word', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 650 } });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(() => {
      window.contextualTranslation = 'сделаем'; window.dictionaryTranslation = 'вещь';
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        if (!['lookupPreview', 'lookup'].includes(request.action)) return { ok: true };
        const alignedSentence = window.contextualTranslation;
        return { ok: true, result: {
          definition: 'An object or idea.', translation: window.dictionaryTranslation,
          sentenceTranslation: `Мы ${alignedSentence} это.`, alignedSentence
        } };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'context.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nThing to do.\n') });
    for (const [contextualTranslation, dictionaryTranslation] of [['сделаем', 'вещь'], ['что', 'вещь'], ['оно', '']]) {
      await page.evaluate(([contextual, dictionary]) => {
        window.contextualTranslation = contextual; window.dictionaryTranslation = dictionary;
      }, [contextualTranslation, dictionaryTranslation]);
      await page.getByRole('button', { name: 'Thing', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
      await card.getByText(`Мы ${contextualTranslation} это.`, { exact: true }).waitFor();
      assert.equal(await card.locator('.translation').textContent(), dictionaryTranslation);
      assert.equal(await card.locator('.sentence-translation mark').textContent(), contextualTranslation);
      await card.getByRole('button', { name: 'Close', exact: true }).click();
    }
  } finally { await browser.close(); }
});

test('dictionary senses, level colors and translated context follow the EngHelper card safely', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 650 } });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(() => {
      window.lookupLevel = 'A1';
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {
        definition: 'Know something.', pos: 'verb', level: window.lookupLevel,
        sentenceTranslation: 'Я <b>знаю</b> это.', alignedSentence: '<b>знаю</b>',
        components: [{ part: '<script>bad()</script>', meaning: '<img src=x onerror=bad()>' }],
        senses: [
          { pos: 'noun', definition: 'An untranslated definition.', translations: [] },
          { pos: 'verb', definition: 'Not repeated above Russian words.', translations: ['знать', 'понимать'] },
          { pos: 'noun', definition: 'Not repeated either.', translations: ['знание'] },
          { pos: 'adjective', definition: 'Excluded fourth sense.', translations: [] }
        ]
      } }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'senses.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nKnow this.\n') });
    for (const [level, color] of [['A1', 'rgb(63, 157, 90)'], ['C2', 'rgb(147, 51, 234)']]) {
      await page.evaluate(level => { window.lookupLevel = level; }, level);
      await page.getByRole('button', { name: 'Know', exact: true }).click();
      const card = page.getByRole('dialog', { name: 'Dictionary', exact: true });
      await card.locator('.sense').first().waitFor();
      assert.deepEqual(await card.locator('.sense').allTextContents(), ['знать, понимать', 'знание noun']);
      assert.deepEqual(await card.locator('.sense-translation').allTextContents(), ['знать, понимать', 'знание']);
      assert.equal(await card.locator('.sense-definition').count(), 0);
      assert.equal(await card.locator('.sentence-translation mark').textContent(), '<b>знаю</b>');
      assert.equal(await card.locator('.component-part').textContent(), '<script>bad()</script>');
      assert.equal(await card.locator('script,img,b').count(), 0, 'lookup text must never become live HTML');
      assert.equal(await card.locator('.level').evaluate(node => getComputedStyle(node).backgroundColor), color);
      const bounds = await card.boundingBox();
      assert.ok(bounds.x >= 11 && bounds.x + bounds.width <= 349, 'card must fit a narrow viewport');
      await card.getByRole('button', { name: 'Close', exact: true }).click();
    }
  } finally { await browser.close(); }
});

test('closing word lookup resumes prior playback without resuming during dialog transitions', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent('<video style="display:block;width:640px;height:360px"></video><button id="outside" style="position:absolute;top:600px;left:760px">Outside</button>');
    await page.evaluate(() => {
      window.playing = true; window.playCalls = 0;
      const video = document.querySelector('video');
      Object.defineProperty(video, 'paused', { get: () => !window.playing });
      video.pause = () => { window.playing = false; };
      video.play = () => { window.playCalls++; window.playing = true; return Promise.resolve(); };
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: { translation: 'Перевод' } }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'resume.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\nAlpha Beta\n') });
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    assert.equal(await page.evaluate(() => window.playing), false);
    await page.locator('#outside').click();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => window.playCalls), 1);
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    await page.getByRole('button', { name: 'Beta', exact: true }).click();
    assert.equal(await page.evaluate(() => window.playCalls), 1, 'switching lookup words must not briefly resume playback');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.evaluate(() => window.playCalls), 2);
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    assert.equal(await page.evaluate(() => window.playCalls), 2, 'opening export must keep the video paused');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await page.evaluate(() => window.playCalls), 3);
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.playCalls), 4);
    await page.evaluate(() => { window.playing = false; });
    await page.getByRole('button', { name: 'Beta', exact: true }).click();
    await page.locator('#outside').click();
    assert.equal(await page.evaluate(() => window.playCalls), 4, 'lookup on a previously paused video must not start playback');
    await page.evaluate(() => {
      window.playing = true;
      const video = document.querySelector('video');
      video.addEventListener('click', () => video.paused ? video.play() : video.pause());
    });
    for (const exportOpen of [false, true]) {
      await page.getByRole('button', { name: 'Alpha', exact: true }).click();
      if (exportOpen) {
        await page.getByRole('button', { name: '+ Anki', exact: true }).click();
        await page.locator('[name=word]').fill('Edited');
      }
      await page.mouse.click(30, 30);
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await page.evaluate(() => window.playing), true, 'the player must not toggle back to pause');
    }
    assert.equal(await page.evaluate(() => window.playCalls), 6);
  } finally { await browser.close(); }
});


test('phrasal verbs use ordered adjacent words, inflections and phrase highlighting', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent('<video style="width:900px;height:500px"></video>');
    await page.evaluate(() => {
      window.requests = [];
      document.querySelector('video').pause = () => {};
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request);
        return { ok: true, result: { translation: 'оказаться', phrasalLemma: request.word === 'wound down' ? 'wind down' : '' } };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    const load = async text => {
      await page.locator('input[type=file]').setInputFiles({ name: 'phrase.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:10,000\n' + text + '\n') });
    };
    const lastWord = () => page.evaluate(() => window.requests.filter(request => request.action === 'lookup').at(-1).word);
    for (const [text, token, lemma] of [['turned out', 'turned', 'turn out'], ['turned out', 'out', 'turn out'], ['wound down', 'down', 'wind down']]) {
      await load('It ' + text + ' pretty fun.');
      await page.getByRole('button', { name: token, exact: true }).click();
      await page.locator('.component-part').waitFor();
      assert.equal(await lastWord(), lemma);
      assert.equal(await page.locator('.caption .selected').count(), 2);
      assert.equal(await page.locator('.context mark').textContent(), text);
      assert.equal(await page.locator('.components-title').textContent(), 'Phrasal verb');
      assert.equal(await page.locator('.component-part').textContent(), lemma);
      assert.equal(await page.locator('.component-meaning').textContent(), 'оказаться');
      await checkTranslationFont(page.locator('.menu'));
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => {
      const original = browser.runtime.sendMessage;
      browser.runtime.sendMessage = async request => {
        if (request.action === 'explainPhrase') {
          window.requests.push(request);
          return { ok: true, result: {
            verbMeaning: 'закончиться', particleRole: 'Запоминайте сочетание целиком.', phraseMeaning: 'в итоге оказаться',
            contrast: 'Важен результат.', verbExample: 'The meeting ended. — Встреча закончилась.',
            phraseExample: 'We ended up staying. — Мы в итоге остались.', patterns: 'end up doing — в итоге сделать'
          } };
        }
        const response = await original(request);
        Object.assign(response.result, { componentMode: window.mode, phraseModelReady: true, components: [{ part: 'stay', meaning: 'остаться' }] });
        return response;
      };
    });
    for (const mode of ['all', 'words', 'phrases', 'off']) {
      await page.evaluate(value => { window.mode = value; window.requests = []; }, mode);
      await load('We ended up staying.');
      await page.getByRole('button', { name: 'ended', exact: true }).click();
      const enabled = ['all', 'phrases'].includes(mode);
      if (enabled) {
        await page.locator('.phrase-notes summary').click();
        assert.deepEqual(await page.locator('.component-part').allTextContents(), ['end', 'up', 'end up']);
        assert.match(await page.locator('.phrase-notes').innerText(), /The meeting ended.*[\s\S]*We ended up staying.*[\s\S]*end up doing/);
      } else assert.equal(await page.locator('.component').count(), 0);
      assert.equal(await page.evaluate(() => requests.filter(r => r.action === 'explainPhrase').length), Number(enabled));
      await page.getByRole('button', { name: 'staying', exact: true }).click();
      assert.equal(await page.locator('.component').count(), Number(['all', 'words'].includes(mode)));
      await page.keyboard.press('Escape');
    }
    await page.evaluate(() => { window.mode = undefined; });
    await load('Autobots, roll out!');
    await page.getByRole('button', { name: 'roll', exact: true }).click();
    assert.equal(await lastWord(), 'roll out');
    assert.equal(await page.locator('.term').textContent(), 'roll out');
    assert.equal(await page.locator('.caption .selected').count(), 2);
    assert.equal(await page.locator('.context mark').textContent(), 'roll out');
    await page.getByRole('button', { name: 'out', exact: true }).click();
    assert.equal(await lastWord(), 'roll out');
    await page.getByRole('button', { name: 'Autobots', exact: true }).click();
    assert.equal(await page.locator('.caption .selected').count(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.caption .selected').count(), 0);
    await load('My head is sticking out\nunder the bumper.');
    await page.getByRole('button', { name: 'sticking', exact: true }).click();
    assert.equal(await lastWord(), 'stick out');
    assert.equal(await page.locator('.context mark').textContent(), 'sticking out');
    assert.equal(await page.locator('.context').textContent(), 'My head is sticking out under the bumper.');
    await load('They rolled out!');
    await page.getByRole('button', { name: 'rolled', exact: true }).click();
    assert.equal(await lastWord(), 'roll out');
    assert.equal(await page.locator('.context mark').textContent(), 'rolled out');
    await page.keyboard.press('Escape');
    for (const text of ['out roll', 'roll, out', 'roll\nout']) {
      await load(text);
      await page.getByRole('button', { name: 'roll', exact: true }).click();
      assert.equal(await lastWord(), 'roll', text + ' must not become a phrasal verb');
      await page.keyboard.press('Escape');
    }
    await load('They gave up, but we gave up too.');
    await page.getByRole('button', { name: 'gave', exact: true }).nth(1).click();
    assert.equal(await lastWord(), 'give up');
    assert.equal(await page.locator('.context mark').evaluate(node => node.previousSibling.textContent), 'They gave up, but we ');
    await page.keyboard.press('Escape');
    await load('Build “products,” don’t re-enter!');
    assert.deepEqual(await page.locator('.caption .word').allTextContents(), ['Build', 'products', 'don’t', 're-enter']);
    await page.getByRole('button', { name: 'products', exact: true }).click();
    assert.equal(await page.locator('.caption .selected').textContent(), 'products');
    assert.equal(await page.locator('.context').textContent(), 'Build “products,” don’t re-enter!');
    await page.keyboard.press('Escape');
    await load('Alpha Beta Gamma');
    await page.getByRole('button', { name: 'Alpha', exact: true }).click();
    await page.keyboard.down('Shift');
    await page.locator('.word').nth(1).hover();
    assert.equal(await page.locator('.caption .selected').textContent(), 'Alpha');
    await page.getByRole('button', { name: 'Gamma', exact: true }).click();
    await page.keyboard.up('Shift');
    assert.equal(await lastWord(), 'Alpha Beta Gamma');
    assert.equal(await page.locator('.caption .selected').count(), 3);
    assert.equal(await page.locator('.context mark').textContent(), 'Alpha Beta Gamma');
  } finally { await browser.close(); }
});

test('audio range starts with the complete reconstructed sentence and keeps text synchronized during free adjustment', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); let currentTime = 3;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 10 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {} }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'sentences.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,025\nBefore.\n\n2\n00:00:02,025 --> 00:00:04,015\nTarget begins\n\n3\n00:00:04,015 --> 00:00:06,075\nand ends.\n\n4\n00:00:06,075 --> 00:00:08,125\nAfter.\n') });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    const range = panel.locator('.audio-range');
    assert.equal(await range.count(), 1);
    assert.equal(await range.locator('input[type=range]').count(), 2);
    const viewport = await panel.getByLabel('Audio start').evaluate(input => ({ min: Number(input.min), max: Number(input.max), start: Number(input.value), end: Number(input.parentElement.querySelector('.audio-range-end').value) }));
    const end = 6.075;
    assert.ok(Math.abs(viewport.min - 0.025) < 1e-9);
    assert.ok(Math.abs(viewport.max - (end + 2)) < 1e-9);
    assert.ok(Math.abs((viewport.start + viewport.end) / 2 - (viewport.min + viewport.max) / 2) < 1e-9, 'initial clip is centered in the available viewport');
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '2.025');
    assert.ok(Math.abs(Number(await panel.getByLabel('Audio end').inputValue()) - end) < 1e-9);
    assert.equal(await panel.getByLabel('Audio start').getAttribute('step'), 'any');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target begins and ends.');
    assert.equal(await panel.locator('.audio-range-hints').textContent(), `Start: 2.025 s   End: ${end.toFixed(3)} s`);

    await panel.getByLabel('Audio end').evaluate(input => { input.value = '6.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '6.5');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target begins and ends. After.');
    await panel.getByText('Range changed — record again before exporting', { exact: true }).waitFor();

    await panel.getByLabel('Audio end').evaluate(input => { input.value = '4.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '4.5', 'right endpoint can move inside a sentence without adding adjacent sentence text');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target begins and ends.');
    await panel.getByLabel('Audio start').evaluate(input => { input.value = '.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(Number(await panel.getByLabel('Audio start').inputValue()), 0.5);
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Before. Target begins and ends.');
  } finally { await browser.close(); }
});

test('native active subtitle track supplies complete expandable audio sentence boundaries', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); let currentTime = 3;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 10 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      const track = video.addTextTrack('subtitles', 'English', 'en');
      track.mode = 'showing';
      const cues = [
        new VTTCue(0, 2, 'Before.'),
        new VTTCue(2, 3, 'The selected'),
        new VTTCue(3, 4, 'sentence ends.'),
        new VTTCue(4, 6, 'After.')
      ];
      cues.forEach(cue => track.addCue(cue));
      Object.defineProperty(track, 'activeCues', { configurable: true, get: () => cues.filter(cue => currentTime >= cue.startTime && currentTime < cue.endTime) });
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {} }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.getByRole('button', { name: 'sentence', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '2');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '4');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'The selected sentence ends.');

    await panel.getByLabel('Audio end').evaluate(input => { input.value = '5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '5');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'The selected sentence ends. After.');
    await panel.getByLabel('Audio end').evaluate(input => { input.value = '3.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '3.5');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'The selected sentence ends.');
    await panel.getByLabel('Audio start').evaluate(input => { input.value = '1'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '1');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Before. The selected sentence ends.');
    await panel.getByLabel('Audio start').evaluate(input => { input.value = '3'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '3');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'The selected sentence ends.');
    await panel.locator('.audio-marker').filter({ hasText: 'The selected sentence ends.' }).click();
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '2');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '4');

    const sentences = ['Before.', 'The selected sentence ends.', 'After.'];
    const steps = [
      ['end', 'ArrowRight', 1, 2], ['end', 'ArrowLeft', 1, 1],
      ['start', 'ArrowLeft', 0, 1], ['start', 'ArrowRight', 1, 1],
      ['end', 'ArrowUp', 1, 2], ['end', 'ArrowDown', 1, 1],
      ['start', 'ArrowDown', 0, 1], ['start', 'ArrowUp', 1, 1],
      ['end', 'PageUp', 1, 2], ['end', 'PageDown', 1, 1],
      ['start', 'PageDown', 0, 1], ['start', 'PageUp', 1, 1],
      ['end', 'End', 1, 2], ['start', 'Home', 0, 2],
      ['start', 'End', 2, 2], ['start', 'ArrowRight', 2, 2],
      ['end', 'Home', 2, 2], ['start', 'Home', 0, 2],
      ['end', 'Home', 0, 0], ['end', 'ArrowLeft', 0, 0],
      ['end', 'End', 0, 2]
    ];
    for (const [edge, key, first, last] of steps) {
      await panel.getByLabel('Audio ' + edge).press(key.startsWith('Arrow') ? 'Shift+' + key : key);
      const start = [0, 2, 4][first], end = [2, 4, 6][last];
      assert.equal(await panel.getByLabel('Audio start').inputValue(), String(start), edge + ' ' + key);
      assert.equal(await panel.getByLabel('Audio end').inputValue(), String(end), edge + ' ' + key);
      assert.equal(await panel.locator('[name=sentence]').inputValue(), sentences.slice(first, last + 1).join(' '));
      assert.equal(await panel.locator('.audio-range-hints').textContent(), 'Start: ' + start.toFixed(3) + ' s   End: ' + end.toFixed(3) + ' s');
      assert.equal(await panel.getByText('Range changed — record again before exporting', { exact: true }).isVisible(), true);
    }
  } finally { await browser.close(); }
});

test('audio range falls back instead of selecting a past sentence after the last cue', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); let currentTime = 9;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 10 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      const track = video.addTextTrack('subtitles', 'English', 'en');
      track.mode = 'showing';
      const cues = [new VTTCue(0, 2, 'Before.'), new VTTCue(2, 4, 'Selected.'), new VTTCue(4, 6, 'After.')];
      cues.forEach(cue => track.addCue(cue));
      Object.defineProperty(track, 'activeCues', { configurable: true, get: () => [cues[1]] });
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {} }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '6.5');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '10');
  } finally { await browser.close(); }
});

test('recording pauses and stops when the selected subtitle end boundary is reached', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); let currentTime = 3;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; setTimeout(() => video.dispatchEvent(new Event('seeked'))); } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 10 });
      Object.defineProperty(video, 'readyState', { configurable: true, get: () => 1 });
      let paused = true;
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
      video.pause = () => { paused = true; }; video.play = () => { paused = false; return Promise.resolve(); };
      const track = video.addTextTrack('subtitles', 'English', 'en'); track.mode = 'showing';
      track.addCue(new VTTCue(2, 6, 'Target sentence.'));
      Object.defineProperty(track, 'activeCues', { configurable: true, get: () => [track.cues[0]] });
      window.stoppedAt = null; window.replayAudio = null;
      window.Audio = class extends EventTarget {
        constructor() { super(); this.currentTime = 0; this.paused = false; window.replayAudio = this; }
        play() { this.paused = false; return Promise.resolve(); }
        pause() { this.paused = true; }
      };
      const audio = { readyState: 'live', muted: false, stop() {} };
      video.captureStream = () => ({ getAudioTracks: () => [audio], getTracks: () => [audio] });
      Object.defineProperty(window, 'MediaStream', { configurable: true, value: class { constructor(tracks) { this.tracks = tracks; } } });
      Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: class extends EventTarget {
        static isTypeSupported() { return true; }
        constructor() { super(); this.state = 'inactive'; }
        start() { this.state = 'recording'; }
        stop() {
          window.stoppedAt = video.currentTime; this.state = 'inactive';
          this.dispatchEvent(new MessageEvent('dataavailable', { data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x80])]) }));
          this.dispatchEvent(new Event('stop'));
        }
      } });
      window.requests = [];
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request);
        return { ok: true, result: { sentenceTranslation: 'Перевод предложения.' } };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.evaluate(() => { SubplayerAudioProcessing.process = async (_context, blob) => ({ blob, quiet: false }); });
    await page.locator('input[type=file]').setInputFiles({ name: 'audio.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nBefore.\n\n2\n00:00:02,000 --> 00:00:06,000\nTarget sentence.\n\n3\n00:00:06,000 --> 00:00:08,000\nAfter.\n') });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await page.waitForFunction(() => !document.querySelector('video').paused);
    const seek = await page.locator('video').evaluate(video => ({ time: video.currentTime, firefox: typeof video.mozCaptureStream === 'function' }));
    assert.equal(seek.time, seek.firefox ? 2.01 : 2, 'only Firefox capture compensates for decoder preroll');
    await page.evaluate(() => {
      const video = document.querySelector('video'); video.currentTime = 6;
      video.dispatchEvent(new Event('timeupdate'));
    });
    await page.waitForFunction(() => window.stoppedAt !== null);
    assert.equal(await page.evaluate(() => window.stoppedAt), 6, 'MediaRecorder must stop at the selected sentence endpoint');
    await panel.getByText('Recorded — ready to export', { exact: true }).waitFor();
    await panel.getByRole('button', { name: 'Replay segment', exact: true }).click();
    await page.evaluate(() => window.replayAudio.dispatchEvent(new Event('ended')));
    await panel.getByText('Segment finished', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Download audio', exact: true }).isEnabled(), true);
    await panel.getByLabel('Audio start').press('ArrowLeft');
    assert.equal(await panel.getByLabel('Audio start').inputValue(), '1.95');
    await panel.getByLabel('Audio end').press('ArrowUp');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '6.05');
    await panel.getByLabel('Audio end').press('ArrowDown');
    assert.equal(await panel.getByLabel('Audio end').inputValue(), '6');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Before. Target sentence.');
    assert.equal(await panel.getByRole('button', { name: 'Download audio', exact: true }).isDisabled(), true);
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await panel.getByText('Record the selected audio range before exporting', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.requests.filter(request => request.action === 'export').length), 0, 'changing the range must invalidate recorded audio and block export');
  } finally { await browser.close(); }
});

test('video audio capture retries a fallback stream and reports no-track failure', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); let currentTime = 3;
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => currentTime, set: value => { currentTime = value; setTimeout(() => video.dispatchEvent(new Event('seeked'))); } });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 10 });
      Object.defineProperty(video, 'readyState', { configurable: true, get: () => 1 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      window.captureCalls = [];
      const stream = tracks => ({ getAudioTracks: () => tracks, getTracks: () => tracks });
      video.captureStream = () => { window.captureCalls.push('standard'); return stream([]); };
      video.mozCaptureStream = () => { window.captureCalls.push('moz'); return stream([{ readyState: 'live', muted: true, stop() {} }]); };
      Object.defineProperty(window, 'MediaStream', { configurable: true, value: class { constructor(tracks) { this.tracks = tracks; } } });
      Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: class extends EventTarget {
        static isTypeSupported() { return true; }
        constructor() { super(); this.state = 'inactive'; }
        start() { this.state = 'recording'; }
        stop() { this.state = 'inactive'; this.dispatchEvent(new Event('stop')); }
      } });
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async () => ({ ok: true, result: {} }) } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'audio.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:06,000\nTarget sentence.\n') });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    await page.waitForFunction(() => window.captureCalls.includes('moz'));
    assert.deepEqual(await page.evaluate(() => window.captureCalls), ['standard', 'moz']);
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();

    await page.evaluate(() => {
      const video = document.querySelector('video');
      video.captureStream = () => { window.captureCalls.push('standard-empty'); return { getAudioTracks: () => [], getTracks: () => [] }; };
      video.mozCaptureStream = () => { window.captureCalls.push('moz-empty'); return { getAudioTracks: () => [], getTracks: () => [] }; };
    });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    await panel.getByText(/No accessible audio track\. Select an audio track/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.captureCalls.slice(-2)), ['standard-empty', 'moz-empty']);
  } finally { await browser.close(); }
});

test('audio range refreshes sentence translation and ignores stale responses and pending manual edits', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => 3, set() {} });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 6 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      window.requests = []; window.pendingTranslations = {};
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage(request) {
        window.requests.push(request);
        if (request.action !== 'lookup') return Promise.resolve({ ok: true });
        if (request.sentence === 'Target sentence.') return Promise.resolve({ ok: true, result: {
          definition: 'Original definition', translation: 'Word translation', sentenceTranslation: 'Initial translation'
        } });
        return new Promise(resolve => { window.pendingTranslations[request.sentence] = resolve; });
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'translations.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nBefore.\n\n2\n00:00:02,000 --> 00:00:04,000\nTarget sentence.\n\n3\n00:00:04,000 --> 00:00:06,000\nAfter.\n') });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    const translation = panel.locator('[name=sentenceTranslation]');
    await page.waitForFunction(() => window.requests.some(request => request.action === 'lookup'));
    await page.waitForFunction(input => input.value === 'Initial translation', await translation.elementHandle());
    await panel.locator('summary').click();
    await panel.locator('[name=definition]').fill('Manual definition');

    await panel.getByLabel('Audio end').press('Shift+ArrowRight');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Target sentence. After.');
    assert.equal(await translation.inputValue(), '', 'a new range must not retain the previous translation');
    await page.waitForFunction(() => window.pendingTranslations['Target sentence. After.']);
    await panel.getByLabel('Audio start').press('ArrowLeft');
    assert.equal(await panel.locator('[name=sentence]').inputValue(), 'Before. Target sentence. After.');
    await page.waitForFunction(() => window.pendingTranslations['Before. Target sentence. After.']);
    await page.evaluate(() => window.pendingTranslations['Before. Target sentence. After.']({ ok: true, result: {
      sentenceTranslation: 'Latest translation', definition: 'Unwanted definition', translation: 'Unwanted word translation'
    } }));
    await page.waitForFunction(input => input.value === 'Latest translation', await translation.elementHandle());
    await page.evaluate(() => window.pendingTranslations['Target sentence. After.']({ ok: true, result: { sentenceTranslation: 'Stale translation' } }));
    assert.equal(await translation.inputValue(), 'Latest translation');
    assert.equal(await panel.locator('[name=definition]').inputValue(), 'Manual definition');
    assert.equal(await panel.locator('[name=translation]').inputValue(), 'Word translation');

    await panel.getByLabel('Audio end').press('Shift+ArrowLeft');
    await page.waitForFunction(() => window.pendingTranslations['Before. Target sentence.']);
    await translation.fill('Manual translation');
    await page.evaluate(() => window.pendingTranslations['Before. Target sentence.']({ ok: true, result: { sentenceTranslation: 'Late automatic translation' } }));
    assert.equal(await translation.inputValue(), 'Manual translation', 'a pending refresh must not overwrite a manual edit');
  } finally { await browser.close(); }
});

test('Anki export textareas size to wrapped content, cap long fields, preserve resize and export text unchanged', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 520 } });
    await page.setContent('<video style="width:320px;height:180px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video'); video.pause = () => {}; video.play = () => Promise.resolve();
      window.requests = []; window.resolveLookup = null;
      window.browser = { storage: { local: { get: async () => ({ subtitleAppearance: { size: 12 } }) }, onChanged: { addListener() {} } }, runtime: { onMessage: { addListener() {} }, sendMessage(request) {
        window.requests.push(request);
        if (request.action === 'lookupPreview') return Promise.resolve({ ok: true, result: { definition: 'Tiny.', translation: 'Short.', sentenceTranslation: 'Brief.' } });
        if (request.action === 'lookup') return new Promise(resolve => { window.resolveLookup = resolve; });
        if (request.action === 'export') { window.exportData = request; return Promise.resolve({ ok: true }); }
        return Promise.resolve({ ok: true });
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    const sentence = 'Selected word ' + 'with many extra wrapped words '.repeat(6) + 'at the end.';
    await page.locator('input[type=file]').setInputFiles({ name: 'sizing.srt', mimeType: 'text/plain', buffer: Buffer.from(`1\n00:00:00,000 --> 00:00:10,000\n${sentence}\n`) });
    await page.getByRole('button', { name: 'Selected', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    const sentenceField = panel.locator('[name=sentence]'), translationField = panel.locator('[name=translation]');
    assert.equal(await translationField.inputValue(), 'Short.');
    const compactHeight = await translationField.evaluate(node => node.getBoundingClientRect().height);
    assert.ok(compactHeight < 48, `short translation should be compact, got ${compactHeight}px`);
    assert.equal(await sentenceField.inputValue(), sentence);
    const sentenceLayout = await sentenceField.evaluate(node => ({ height: node.getBoundingClientRect().height, scrollHeight: node.scrollHeight }));
    assert.ok(sentenceLayout.height > 48, 'wrapped sentence starts taller than the default two-row field');
    assert.ok(sentenceLayout.scrollHeight <= sentenceLayout.height + 2, 'wrapped sentence is visible without an inner scrollbar');

    const rect = await translationField.boundingBox();
    await page.mouse.move(rect.x + rect.width - 3, rect.y + rect.height - 3);
    await page.mouse.down(); await page.mouse.move(rect.x + rect.width - 3, rect.y + rect.height + 55, { steps: 5 }); await page.mouse.up();
    const manualHeight = await translationField.evaluate(node => node.getBoundingClientRect().height);
    assert.ok(manualHeight > compactHeight + 20, 'native vertical resize remains available');
    const longTranslation = 'A much longer translated phrase '.repeat(18).trim();
    const longDefinition = 'A long definition that should grow when its collapsed field becomes visible.\n'.repeat(6).trim();
    await page.waitForFunction(() => window.resolveLookup);
    await page.evaluate(({ longTranslation, longDefinition }) => window.resolveLookup({ ok: true, result: {
      translation: longTranslation, definition: longDefinition, sentenceTranslation: longTranslation
    } }), { longTranslation, longDefinition });
    await page.waitForFunction(([node, text]) => node.value === text, [await translationField.elementHandle(), longTranslation]);
    assert.equal(await translationField.evaluate(node => node.getBoundingClientRect().height), manualHeight, 'late lookup preserves the manual resize');
    await panel.locator('summary').click();
    const definitionField = panel.locator('[name=definition]');
    await page.waitForFunction(node => node.style.height !== '', await definitionField.elementHandle());
    const definitionLayout = await definitionField.evaluate(node => ({ height: node.getBoundingClientRect().height, scrollHeight: node.scrollHeight }));
    assert.ok(definitionLayout.height > 48, 'collapsed long fields are sized when shown');
    assert.ok(definitionLayout.height <= 240, 'long fields have a reasonable initial height cap');
    assert.ok(definitionLayout.scrollHeight > definitionLayout.height, 'very long text remains scrollable within its field');
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'narrow export panel does not overflow horizontally');
    await panel.locator('input[type=checkbox]').uncheck();
    await panel.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForFunction(() => window.exportData);
    const exported = await page.evaluate(() => window.exportData);
    assert.equal(exported.sentence, sentence);
    assert.equal(exported.translation, longTranslation);
    assert.equal(exported.definition, longDefinition);
  } finally { await browser.close(); }
});

test('audio timeline places sentence starts under the range and zoom preserves the selected clip', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 650 } });
    await page.setContent('<video style="width:640px;height:360px"></video>');
    await page.evaluate(() => {
      const video = document.querySelector('video');
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => 3, set() {} });
      Object.defineProperty(video, 'duration', { configurable: true, get: () => 12 });
      video.pause = () => {}; video.play = () => Promise.resolve();
      window.requests = [];
      window.browser = { runtime: { onMessage: { addListener() {} }, sendMessage: async request => {
        window.requests.push(request); return { ok: true, result: { sentenceTranslation: 'Target translation' } };
      } } };
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'timeline.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nBefore.\n\n2\n00:00:02,000 --> 00:00:04,000\nTarget sentence.\n\n3\n00:00:04,000 --> 00:00:06,000\nAfter.\n\n4\n00:00:10,000 --> 00:00:12,000\nLater.\n') });
    await page.getByRole('button', { name: 'Target', exact: true }).click();
    await page.getByRole('button', { name: '+ Anki', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Anki Export', exact: true });
    const marker = panel.locator('.audio-marker').filter({ hasText: 'After.' });
    const before = await marker.boundingBox();
    const range = await panel.locator('.audio-range').boundingBox();
    assert.ok(before && range && before.y >= range.y + range.height, 'sentence markers must be below the range');
    const selected = await panel.getByLabel('Audio start').inputValue();
    const end = await panel.getByLabel('Audio end').inputValue();
    const sentence = await panel.locator('[name=sentence]').inputValue();
    const requests = await page.evaluate(() => window.requests.length);
    await panel.getByRole('button', { name: 'Zoom in', exact: true }).click();
    const zoomed = await marker.boundingBox();
    assert.ok(zoomed && Math.abs(zoomed.x - before.x) > 2, 'zoom must change time-based marker spacing');
    await panel.getByRole('button', { name: 'Zoom out', exact: true }).click();
    const restored = await marker.boundingBox();
    assert.ok(restored && Math.abs(restored.x - before.x) < 1, 'zoom out must restore the previous timeline scale');
    assert.equal(await panel.getByLabel('Audio start').inputValue(), selected);
    assert.equal(await panel.getByLabel('Audio end').inputValue(), end);
    assert.equal(await panel.locator('[name=sentence]').inputValue(), sentence);
    assert.equal(await page.evaluate(() => window.requests.length), requests, 'zoom must not trigger another translation lookup');
  } finally { await browser.close(); }
});

test('expression selection recognizes phrases, separable verbs and contractions without crossing punctuation', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<div id="caption"></div>');
    await page.addScriptTag({ path: 'extension/subtitles/selection.js' });
    const results = await page.evaluate(async () => {
      const caption = document.querySelector('#caption');
      const state = { caption, visible: true, lookupGeneration: 0 };
      let result;
      const selection = SubplayerSelection({ states: [state], send: async () => null,
        showWord: (_state, selected, _sentence, phrase, _word, highlight, nodes, phrasal) => {
          result = { selected, phrase, highlight, words: nodes.map(node => node.textContent), phrasal };
        } });
      async function click(text, index) {
        state.phraseStart = null; caption.replaceChildren();
        const row = document.createElement('div'); caption.append(row);
        const parts = text.split(/([a-z]+(?:['’][a-z]+)?)/i);
        for (let i = 0; i < parts.length; i++) {
          if (i % 2 === 0) row.append(parts[i]);
          else { const word = document.createElement('button'); word.className = 'word'; word.textContent = parts[i]; row.append(word); selection.bindWord(state, word, parts[i], text, row); }
        }
        row.querySelectorAll('.word')[index].click();
        await new Promise(resolve => setTimeout(resolve, 0));
        return result;
      }
      return [await click('A piece of cake!', 2), await click('As far as I know.', 4),
        await click('Make a decision.', 1), await click('You might as well go.', 2),
        await click('She turned it off.', 2), await click('gonna', 0), await click('gotta', 0),
        await click("would've", 0), await click('A piece, of cake.', 1)];
    });
    assert.deepEqual(results.slice(0, 5).map(result => result.selected), ['A piece of cake', 'As far as I know', 'make a decision', 'You might as well', 'turn off']);
    assert.equal(results[4].highlight, 'turned it off');
    assert.deepEqual(results[4].words, ['turned', 'it', 'off']);
    assert.equal(results[4].phrasal, true);
    assert.deepEqual(results.slice(5).map(result => result.selected), ['going to', 'got to', 'would have', 'piece']);
    assert.deepEqual(results.slice(5, 8).map(result => result.highlight), ['gonna', 'gotta', "would've"]);
    assert.equal(results[8].phrase, false);
  } finally { await browser.close(); }
});

test('arrow mode seeks between sentences across and within cues and respects edit controls and settings changes', async () => {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent('<video style="width:640px;height:360px"></video><input id="edit">');
    await page.evaluate(() => {
      window.browser = { storage: {
        local: { get: async () => ({ arrowMode: 'subtitles' }) },
        onChanged: { addListener(fn) { window.changeSettings = fn; } }
      } };
      Object.defineProperty(document.querySelector('video'), 'currentTime', { writable: true, value: 1 });
    });
    for (const path of require('./content-scripts.cjs')) await page.addScriptTag({ path });
    await page.locator('input[type=file]').setInputFiles({ name: 'test.srt', mimeType: 'text/plain',
      buffer: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nAre you\n\n' +
        '2\n00:00:02,000 --> 00:00:04,000\nready?\n\n' +
        '3\n00:00:04,000 --> 00:00:08,000\nYes. Next.\n') });
    await page.locator('.word').first().waitFor();
    const time = () => page.locator('video').evaluate(video => video.currentTime);
    await page.keyboard.press('ArrowRight');
    assert.equal(await time(), 4, 'skip the continuation of the current sentence');
    await page.keyboard.press('ArrowRight');
    assert.equal(await time(), 6, 'reach the second sentence in the same cue');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await time(), 4);
    await page.keyboard.press('ArrowLeft');
    assert.equal(await time(), 0);
    await page.locator('#edit').press('ArrowRight');
    assert.equal(await time(), 0);
    await page.evaluate(() => {
      document.activeElement.blur();
      window.changeSettings({ arrowMode: { newValue: 'player' } }, 'local');
    });
    await page.keyboard.press('ArrowRight');
    assert.equal(await time(), 0);
  } finally { await browser.close(); }
});
