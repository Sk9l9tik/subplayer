const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

async function launch() {
  const browser = process.env.SUBPLAYER_BROWSER === 'firefox'
    ? await firefox.launch({ headless: true })
    : await chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.route('http://options.test/**', async route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (file === 'dictionary.js') return route.fulfill({ contentType: 'application/javascript', body: '' });
    const contentType = file.endsWith('.js') ? 'application/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    await route.fulfill({ body: await fs.readFile('extension/' + file), contentType });
  });
  await page.addInitScript(() => {
    window.saved = { enghelperSettings: { openRouterKey: 'old-key', openRouterModel: '', ankiDeck: 'My Deck', ankiModel: 'Basic', ankiKey: 'anki-secret' } };
    window.messages = [];
    window.dictionary = { name: 'Starter', count: 2 };
    window.browser = {
      storage: { local: {
        get: async key => ({ [key]: structuredClone(window.saved[key]) }),
        set: async values => Object.assign(window.saved, structuredClone(values))
      } },
      runtime: { sendMessage: async message => { window.messages.push(message); return { ok: true, result: { lookup: true, export: true, dictionariesAvailable: true, translationConfigured: true, dictionary: window.dictionary } }; } }
    };
    window.SubplayerDictionary = {
      status: async () => structuredClone(window.dictionary),
      importFile: async file => { window.dictionary = { name: file.name, count: 3 }; return structuredClone(window.dictionary); },
      clear: async () => { window.dictionary = { name: '', count: 0 }; }
    };
  });
  await page.goto('http://options.test/options.html');
  await page.getByRole('heading', { name: 'Options', exact: true }).waitFor();
  return { browser, page };
}

test('options load and save local settings without inventing an OpenRouter model', async () => {
  const { browser, page } = await launch();
  try {
    const key = page.getByLabel('OpenRouter API key');
    const model = page.getByLabel('OpenRouter model');
    assert.equal(await key.inputValue(), 'old-key');
    assert.equal(await model.inputValue(), '', 'model remains blank when no model has been configured');
    assert.equal(await page.getByLabel('Deck').inputValue(), 'My Deck');
    assert.equal(await page.getByLabel('Note type').inputValue(), 'Basic');
    assert.equal(await page.locator('#dictionary-status').textContent(), 'Starter: 2 entries');
    assert.match(await page.locator('.help').first().textContent(), /stored locally.*without encryption/i);
    assert.match(await page.locator('.help').first().textContent(), /word and sentence are sent to OpenRouter/i);

    await model.fill('provider/model-choice');
    await page.getByLabel('Deck').fill('Mining');
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Settings saved.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.saved.enghelperSettings), {
      openRouterKey: 'old-key', openRouterModel: 'provider/model-choice', ankiDeck: 'Mining', ankiModel: 'Basic', ankiKey: 'anki-secret'
    });
  } finally { await browser.close(); }
});

test('dictionary import and clear use the local dictionary API and report status', async () => {
  const { browser, page } = await launch();
  try {
    await page.locator('#dictionary-file').setInputFiles({ name: 'words.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from('word\tdefinition\nhello\tgreeting\n') });
    await page.getByRole('button', { name: 'Import dictionary', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Imported 3 entries from words.tsv.' }).waitFor();
    assert.equal(await page.locator('#dictionary-status').textContent(), 'words.tsv: 3 entries');
    assert.equal(await page.getByRole('button', { name: 'Clear dictionary', exact: true }).isEnabled(), true);
    await page.getByRole('button', { name: 'Clear dictionary', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Local dictionary cleared.' }).waitFor();
    assert.equal(await page.locator('#dictionary-status').textContent(), 'No dictionary imported.');
    assert.equal(await page.getByRole('button', { name: 'Clear dictionary', exact: true }).isDisabled(), true);
  } finally { await browser.close(); }
});

test('connection check reports each service and surfaces Anki warnings', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByRole('button', { name: 'Check services', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'AnkiConnect: available; dictionary: 2 entries; translation: configured.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.messages), [{ action: 'status' }]);
    await page.evaluate(() => { window.browser.runtime.sendMessage = async message => {
      window.messages.push(message);
      return { ok: true, result: { lookup: true, export: false, dictionariesAvailable: false, translationConfigured: false, dictionary: { name: '', count: 0 }, warning: 'AnkiConnect: connection refused' } };
    }; });
    await page.getByRole('button', { name: 'Check services', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'AnkiConnect: unavailable; dictionary: 0 entries; translation: not configured. Warning: AnkiConnect: connection refused' }).waitFor();
    assert.equal(await page.getByRole('status').textContent(), 'AnkiConnect: unavailable; dictionary: 0 entries; translation: not configured. Warning: AnkiConnect: connection refused');
  } finally { await browser.close(); }
});
