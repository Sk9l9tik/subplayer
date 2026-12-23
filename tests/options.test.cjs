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
    window.saved = window.frameElement ? parent.saved : JSON.parse(sessionStorage.getItem('saved') || 'null') || { enghelperSettings: { openRouterKey: 'old-key', openRouterModel: '', ankiDeck: 'My Deck', ankiModel: 'Basic', ankiKey: 'anki-secret' } };
    window.messages = [];
    window.dictionary = { name: 'Starter', count: 2 };
    window.browser = {
      commands: {
        getAll: async () => [{ name: 'toggle-transcript', shortcut: sessionStorage.getItem('transcriptShortcut') ?? 'Alt+Shift+T' }],
        update: async ({ name, shortcut }) => { if (name === 'toggle-transcript') sessionStorage.setItem('transcriptShortcut', shortcut); },
        reset: async name => { if (name === 'toggle-transcript') sessionStorage.removeItem('transcriptShortcut'); }
      },
      storage: { local: {
        get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(window.saved[key])])),
        set: async values => { Object.assign(window.saved, structuredClone(values)); sessionStorage.setItem('saved', JSON.stringify(window.saved)); }
      } },
      tabs: { get: async id => ({ id, url: 'https://video.example.test/watch' }), query: async () => [{ id: 99, url: 'http://options.test/options.html' }], sendMessage: async (id, message) => { window.messages.push({ id, message }); return { ok: true }; } },
      runtime: { sendMessage: async message => { window.messages.push(message); return { ok: true, result: { lookup: true, export: true, dictionariesAvailable: true, translationConfigured: true, dictionary: window.dictionary } }; } }
    };
    window.SubplayerDictionary = {
      status: async () => structuredClone(window.dictionary),
      importFiles: async (files, type) => { window.importedNames = Array.from(files, file => file.name); window.importedType = type; window.dictionary = { name: files[0].name, count: 3 }; return structuredClone(window.dictionary); },
      installDefaults: async progress => { progress('wiktionary.tsv: 10 MiB'); window.dictionary = { name: 'Dictionaries', count: 6, files: [{ name: 'wiktionary.tsv', size: 1234 }, { name: 'frequency.tsv', size: 500 }] }; return structuredClone(window.dictionary); },
      clear: async () => { window.dictionary = { name: '', count: 0 }; }
    };
  });
  await page.goto('http://options.test/options.html');
  await page.getByRole('heading', { name: 'Subplayer Settings', exact: true }).waitFor();
  return { browser, page };
}

test('popup and settings link to the local guide with switchable English and Russian instructions', async () => {
  const { browser, page } = await launch();
  try {
    assert.equal(await page.getByRole('link', { name: 'Guide' }).getAttribute('href'), 'guide.html');
    await page.locator('#settings-language').selectOption('ru');
    await page.getByRole('link', { name: 'Руководство' }).waitFor();
    await page.goto('http://options.test/popup.html');
    const link = page.getByRole('link', { name: 'Руководство' });
    assert.equal(await link.getAttribute('target'), '_blank');
    await page.goto(await link.evaluate(node => node.href));
    await page.getByRole('heading', { name: 'Первый перевод' }).waitFor();
    await page.setViewportSize({ width: 340, height: 600 });
    for (const [lang, heading] of [['ru', 'Решение проблем'], ['en', 'Troubleshooting']]) {
      await page.locator('select').selectOption(lang);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      await page.getByRole('heading', { name: heading }).waitFor();
      assert.equal(await page.locator('article:visible').count(), 1);
      assert.ok(await page.locator('article:visible details').count() >= 4);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.equal(await page.evaluate(() => window.saved.settingsLanguage), 'ru');
  } finally { await browser.close(); }
});

test('framing sample previews the selected crop and dictionary analysis is opt-in', async () => {
  const { browser, page } = await launch();
  try {
    const preview = page.getByRole('img', { name: 'Sample screenshot' });
    const mode = page.getByLabel('Screenshot framing');
    const toggle = page.locator('#show-analysis');
    assert.equal(await toggle.isChecked(), false);
    const crop = await preview.boundingBox();
    assert.ok(crop.x > (await mode.boundingBox()).x);
    await mode.selectOption('full');
    assert.ok((await preview.boundingBox()).height > crop.height);
    await toggle.check();
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.waitForFunction(() => saved.enghelperSettings.showAnalysis === true);
    await page.reload();
    await page.locator('#settings-fields:enabled').waitFor();
    assert.equal(await toggle.isChecked(), true);
    await toggle.uncheck();
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.waitForFunction(() => !saved.enghelperSettings.showAnalysis);
  } finally { await browser.close(); }
});

test('options load and save local settings without inventing an OpenRouter model', async () => {
  const { browser, page } = await launch();
  try {
    const key = page.getByLabel('API key');
    const model = page.getByLabel('Model IDs');
    const url = page.getByLabel('API URL');
    assert.equal(await key.inputValue(), 'old-key');
    assert.equal(await model.inputValue(), '', 'model remains blank when no model has been configured');
    assert.equal(await url.inputValue(), 'https://openrouter.ai/api/v1/chat/completions', 'API URL defaults to OpenRouter');
    assert.equal(await page.getByLabel('Deck').inputValue(), 'My Deck');
    assert.equal(await page.getByLabel('Note type').inputValue(), 'Basic');
    assert.equal(await page.getByLabel('Screenshot framing').inputValue(), 'crop');
    assert.equal(await page.locator('#dictionary-status').textContent(), 'Starter: 2 entries');
    const privacy = page.locator('#services .help[data-i18n^="The key is stored locally"]');
    assert.match(await privacy.textContent(), /stored locally.*without encryption/i);
    assert.match(await privacy.textContent(), /Model mode sends the word and sentence.*↻ also sends recent translations/i);

    assert.equal(await page.locator('#word-provider').inputValue(), 'yandex');
    assert.equal(await page.locator('#component-mode').inputValue(), 'all');
    await page.locator('#component-mode').selectOption('phrases');
    await page.locator('#word-provider').selectOption('model');
    await page.locator('#arrow-mode').selectOption('subtitles');
    await page.getByLabel('Screenshot framing').selectOption('full');
    await model.fill('provider/model-choice');
    await page.getByLabel('Deck').fill('Mining');
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Settings saved.' }).waitFor();
    assert.equal(await page.evaluate(() => window.saved.arrowMode), 'subtitles');
    assert.equal(await page.evaluate(() => window.saved.screenshotMode), 'full');
    assert.deepEqual(await page.evaluate(() => window.saved.enghelperSettings), {
      componentMode: 'phrases', wordProvider: 'model', translationUrl: 'https://openrouter.ai/api/v1/chat/completions', openRouterKey: 'old-key', openRouterModel: 'provider/model-choice', ankiDeck: 'Mining', ankiModel: 'Basic', ankiKey: 'anki-secret'
    });
  } finally { await browser.close(); }
});

test('settings add, persist and remove custom Anki field names without changing built-in mappings', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByText('Field mapping', { exact: true }).click();
    const add = page.getByRole('button', { name: 'Add custom field', exact: true });
    const save = page.getByRole('button', { name: 'Save settings', exact: true });
    await page.getByLabel('Expression', { exact: true }).fill('Front');
    await add.click();
    const names = page.getByLabel('Anki field name', { exact: true });
    await names.first().fill('  My notes  ');
    await add.click();
    await names.last().fill('Front');
    await save.click();
    await page.getByRole('alert').filter({ hasText: 'Each custom Anki field needs a unique name' }).waitFor();
    assert.equal(await page.evaluate(() => saved.enghelperSettings.ankiCustomFields), undefined);
    await names.last().fill('Определение');
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Settings saved.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => saved.enghelperSettings.ankiCustomFields), ['My notes', 'Определение']);
    await page.reload();
    await page.getByText('Field mapping', { exact: true }).click();
    assert.equal(await names.first().inputValue(), 'My notes');
    assert.equal(await names.last().inputValue(), 'Определение');
    const remove = page.getByRole('button', { name: 'Remove custom field', exact: true });
    await remove.first().click();
    await remove.first().click();
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Settings saved.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => saved.enghelperSettings.ankiFields), { Expression: 'Front' });
    assert.equal(await page.evaluate(() => saved.enghelperSettings.ankiCustomFields), undefined);
  } finally { await browser.close(); }
});

test('service configurations save, switch, update and delete without exposing keys or losing Anki edits', async () => {
  const { browser, page } = await launch();
  try {
    const external = [];
    page.on('request', request => { if (!request.url().startsWith('http://options.test/')) external.push(request.url()); });
    const select = page.getByLabel('Saved configuration');
    const name = page.getByLabel('Configuration name');
    const model = page.getByLabel('Model IDs');
    const key = page.getByLabel('API key');
    await page.getByLabel('Deck').fill('Unsaved deck');
    await name.fill('Router free');
    await model.fill('vendor/free');
    await page.getByRole('button', { name: 'Save new configuration', exact: true }).click();
    await page.locator('#status').filter({ hasText: 'Configuration saved.' }).waitFor();
    const router = await select.inputValue();
    assert.equal(await page.evaluate(() => saved.enghelperSettings.ankiDeck), 'My Deck');
    assert.equal(await page.getByLabel('Deck').inputValue(), 'Unsaved deck');
    await page.getByLabel('Provider', { exact: true }).selectOption('tokenharbor');
    assert.equal(await key.inputValue(), 'old-key', 'choosing a provider does not silently replace the key');
    assert.equal(await page.getByLabel('API URL').inputValue(), 'https://tokenharbor.ai/v1');
    await key.fill('thk_private-second');
    await model.fill('harbor-model');
    await name.fill('Harbor');
    await page.getByRole('button', { name: 'Save new configuration', exact: true }).click();
    await page.waitForFunction(() => saved.translationProfiles.profiles.length === 2);
    const harbor = await select.inputValue();
    assert.notEqual(router, harbor);
    assert.deepEqual(await page.locator('#service-profile option').allTextContents(), ['Current configuration', 'Router free — OpenRouter · vendor/free', 'Harbor — TokenHarbor · harbor-model']);
    assert.doesNotMatch(await page.locator('body').textContent(), /old-key|thk_private-second/);
    assert.equal(await key.getAttribute('type'), 'password');
    await select.selectOption(router);
    await page.waitForFunction(() => saved.enghelperSettings.openRouterKey === 'old-key');
    assert.equal(await model.inputValue(), 'vendor/free');
    assert.equal(await page.getByLabel('Provider', { exact: true }).inputValue(), 'openrouter');
    assert.equal(await page.getByLabel('Deck').inputValue(), 'Unsaved deck');
    await page.reload();
    await select.waitFor();
    assert.equal(await select.inputValue(), router);
    assert.equal(await key.inputValue(), 'old-key');
    await select.selectOption(harbor);
    await page.waitForFunction(() => saved.enghelperSettings.openRouterKey === 'thk_private-second');
    await name.fill('Harbor renamed');
    await model.fill('harbor-updated');
    await page.getByRole('button', { name: 'Update selected', exact: true }).click();
    await page.waitForFunction(id => saved.translationProfiles.profiles.find(profile => profile.id === id).openRouterModel === 'harbor-updated', harbor);
    assert.equal(await select.locator('option').count(), 3);
    await page.getByRole('button', { name: 'Delete selected', exact: true }).click();
    await page.waitForFunction(() => saved.translationProfiles.profiles.length === 1);
    assert.equal(await key.inputValue(), 'thk_private-second', 'deletion does not clear active API credentials');
    assert.equal(await select.inputValue(), '');
    assert.equal(await page.evaluate(() => saved.enghelperSettings.openRouterModel), 'harbor-updated');
    assert.equal(await page.evaluate(() => saved.enghelperSettings.ankiKey), 'anki-secret');
    await page.reload();
    assert.equal(await select.locator('option').count(), 2);
    assert.equal(await key.inputValue(), 'thk_private-second');
    assert.deepEqual(await page.evaluate(() => window.messages), []);
    assert.deepEqual(external, [], 'profile operations never call translation services');
    await page.getByLabel('Extension language').selectOption('ru');
    assert.equal(await page.getByLabel('Сохранённая конфигурация').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Сохранить новую конфигурацию', exact: true }).count(), 1);
  } finally { await browser.close(); }
});

test('configuration application failures keep the active API settings and report an accessible error', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByLabel('Configuration name').fill('Saved');
    await page.getByRole('button', { name: 'Save new configuration', exact: true }).click();
    await page.locator('#status').filter({ hasText: 'Configuration saved.' }).waitFor();
    const id = await page.getByLabel('Saved configuration').inputValue();
    await page.getByLabel('Saved configuration').selectOption('');
    await page.waitForFunction(() => saved.translationProfiles.selectedId === '');
    await page.getByLabel('API key').fill('unsaved-key');
    await page.evaluate(() => { browser.storage.local.set = async () => { throw new Error('Storage write failed'); }; });
    await page.getByLabel('Saved configuration').selectOption(id);
    await page.getByRole('alert').filter({ hasText: 'Storage write failed' }).waitFor();
    assert.equal(await page.getByLabel('Saved configuration').inputValue(), '');
    assert.equal(await page.getByLabel('API key').inputValue(), 'unsaved-key');
    assert.equal(await page.evaluate(() => saved.enghelperSettings.openRouterKey), 'old-key');
    assert.equal(await page.getByRole('button', { name: 'Update selected', exact: true }).isDisabled(), true);
  } finally { await browser.close(); }
});

test('warnings and errors use distinct labelled styles and disabled dictionaries can still be cleared', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByRole('button', { name: 'Import dictionary', exact: true }).click();
    const status = page.locator('#status');
    assert.equal(await status.getAttribute('data-severity'), 'warning');
    assert.equal(await status.getAttribute('data-label'), 'Warning');
    const warning = await status.evaluate(el => ({ color: getComputedStyle(el).color, border: getComputedStyle(el).borderLeftColor, prefix: getComputedStyle(el, '::before').content }));
    assert.match(warning.prefix, /Warning/);
    await page.evaluate(() => { SubplayerDictionary.importFiles = async () => { throw new Error('Invalid dictionary entry'); }; });
    await page.locator('#dictionary-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await page.getByRole('button', { name: 'Import dictionary', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Invalid dictionary entry' }).waitFor();
    assert.equal(await status.getAttribute('data-severity'), 'error');
    assert.equal(await status.getAttribute('data-label'), 'Error');
    const error = await status.evaluate(el => ({ color: getComputedStyle(el).color, border: getComputedStyle(el).borderLeftColor }));
    assert.notEqual(error.color, warning.color);
    assert.notEqual(error.border, warning.border);
    await page.evaluate(() => {
      dictionary = { count: 0, files: [{ name: 'disabled.tsv', size: 12 }], warnings: ['Missing CEFR dictionary'] };
      document.dispatchEvent(new Event('dictionarychange'));
    });
    await page.locator('#dictionary-status').filter({ hasText: 'Installed dictionaries are disabled.' }).waitFor();
    assert.equal(await page.locator('#dictionary-status').getAttribute('data-severity'), 'warning');
    assert.equal(await page.getByRole('button', { name: 'Clear dictionary', exact: true }).isEnabled(), true);
    await page.getByRole('button', { name: 'Clear dictionary', exact: true }).click();
    await status.filter({ hasText: 'Local dictionary cleared.' }).waitFor();
    assert.equal(await status.getAttribute('data-severity'), 'info');
    assert.equal(await page.locator('#dictionary-status').getAttribute('data-severity'), 'info');
  } finally { await browser.close(); }
});

test('dictionary installation lists files and typed import forwards the selected type', async () => {
  const { browser, page } = await launch();
  try {
    await page.locator('#install-dictionaries').click();
    await page.locator('#status').filter({ hasText: 'Dictionaries installed.' }).waitFor();
    assert.deepEqual(await page.locator('#dictionary-files li').allTextContents(), ['wiktionary.tsv — 0.00 MiB', 'frequency.tsv — 0.00 MiB']);
    assert.match(await page.locator('#dictionaries p[data-i18n^="Download the complete EngHelper set"]').textContent(), /Pronunciation files are not installed/i);
    assert.equal(await page.locator('#dictionary-type option[value="audio"]').count(), 1, 'manual pronunciation index import remains available');
    assert.equal(await page.locator('#enghelper-folder').count(), 0);
    await page.locator('#dictionary-type').selectOption('simple');
    await page.locator('#dictionary-file').setInputFiles({ name: 'mine.tsv', mimeType: 'text/plain', buffer: Buffer.from('book\tnoun\tprinted work\n') });
    await page.locator('#import-dictionary').click();
    await page.locator('#status').filter({ hasText: 'Imported 3 entries from mine.tsv.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.importedNames), ['mine.tsv']);
    assert.equal(await page.evaluate(() => window.importedType), 'simple');
    assert.equal(await page.locator('#clear-dictionary').isEnabled(), true);
    assert.match(await page.locator('#services .help').first().textContent(), /sent to Yandex.*even without a translation API key/);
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

test('audio pads, cache minutes and shortcut edits persist and reject conflicts', async () => {
  const { browser, page } = await launch();
  try {
    for (const [id, initial, next] of [['audio-before', '150', '0'], ['audio-after', '250', '450'], ['cache-minutes', '5', '60']]) {
      const input = page.locator('#' + id);
      assert.equal(await input.inputValue(), initial);
      await input.fill(next); await input.blur();
    }
    const edit = async (name, key) => {
      const button = page.getByRole('button', { name, exact: true });
      await button.click(); await button.press(key);
    };
    await edit('Player controls', 'Alt+Shift+T');
    assert.equal(await page.locator('#status').textContent(), 'Shortcut already in use.');
    await edit('Player controls', 'Control+Shift+K');
    await edit('Subtitle transcript', 'Alt+Shift+Y');
    await page.reload();
    assert.deepEqual(await page.evaluate(() => [saved.audioBeforeMs, saved.audioAfterMs, saved.translationCacheMinutes]), [0, 450, 60]);
    assert.equal(await page.locator('kbd[data-action=controls]').textContent(), 'Ctrl+Shift+K');
    assert.equal(await page.locator('kbd[data-command=toggle-transcript]').textContent(), 'Alt+Shift+Y');
    await edit('Player controls', 'Backspace');
    assert.equal(await page.locator('kbd[data-action=controls]').textContent(), '—');
    await page.locator('li:has(kbd[data-action=controls]) button').last().click();
    assert.equal(await page.locator('kbd[data-action=controls]').textContent(), 'Alt+Shift+O');
  } finally { await browser.close(); }
});

test('transcript placement defaults to side, saves immediately and shows the configured Firefox shortcut', async () => {
  const { browser, page } = await launch();
  try {
    const placement = page.getByLabel('Transcript placement', { exact: true });
    assert.equal(await placement.inputValue(), 'side');
    await placement.selectOption('overlay');
    assert.equal(await page.evaluate(() => saved.transcriptPlacement), 'overlay');
    await page.evaluate(() => sessionStorage.setItem('transcriptShortcut', 'Ctrl+Shift+Y'));
    await page.reload();
    assert.equal(await placement.inputValue(), 'overlay');
    assert.equal(await page.locator('[data-command="toggle-transcript"]').textContent(), 'Ctrl+Shift+Y');
    await page.locator('#settings-language').selectOption('ru');
    const localized = page.getByLabel('Расположение панели субтитров', { exact: true });
    assert.deepEqual(await localized.locator('option').allTextContents(), ['Сбоку', 'Поверх видео']);
    assert.match(await page.locator('#transcript-placement + .help').textContent(), /перетащите её границу/);
    await localized.selectOption('side');
    assert.equal(await page.evaluate(() => saved.transcriptPlacement), 'side');
  } finally { await browser.close(); }
});

test('language selection localizes every settings section and restores English without losing edits', async () => {
  const { browser, page } = await launch();
  try {
    const language = page.getByLabel('Extension language');
    const deck = page.getByLabel('Deck');
    const model = page.getByLabel('Model IDs');
    await deck.fill('Unsaved deck');
    await model.fill('temporary/model');
    const url = page.url();

    await language.selectOption('ru');
    await page.getByRole('heading', { name: 'Словари', exact: true }).waitFor();
    assert.equal(await page.locator('#dictionary-status').textContent(), 'Starter: 2 записи');
    assert.equal(await page.getByLabel('Язык расширения').count(), 1);
    assert.equal(await page.getByLabel('Файл словаря').count(), 1);
    assert.equal(await page.getByLabel('Колода').inputValue(), 'Unsaved deck');
    assert.equal(await page.getByLabel('Идентификаторы моделей').inputValue(), 'temporary/model');
    await page.getByRole('button', { name: 'Проверить сервисы', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Все сервисы работают.' }).waitFor();
    await page.locator('#dictionary-file').setInputFiles({ name: 'words.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from('word\tdefinition\nhello\tgreeting\n') });
    await page.getByRole('button', { name: 'Импортировать словарь', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Импортировано 3 записи из words.tsv.' }).waitFor();
    assert.equal(page.url(), url);

    await page.getByLabel('Язык расширения').selectOption('en');
    await page.getByRole('heading', { name: 'Dictionaries', exact: true }).waitFor();
    assert.deepEqual(await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link').allTextContents(), ['General', 'Shortcuts', 'Appearance', 'Dictionaries', 'Anki', 'Services']);
    assert.equal(await page.getByLabel('Deck').inputValue(), 'Unsaved deck');
    assert.equal(await page.getByLabel('Model IDs').inputValue(), 'temporary/model');
    assert.equal(page.url(), url);
  } finally { await browser.close(); }
});

test('connection check reports each service and surfaces Anki warnings', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByRole('button', { name: 'Check services', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'All services OK.' }).waitFor();
    assert.equal(await page.locator('#status').textContent(), 'All services OK.');
    assert.deepEqual(await page.evaluate(() => window.messages), [{ action: 'status', checkTranslation: true, translationSettings: { translationUrl: 'https://openrouter.ai/api/v1/chat/completions', openRouterKey: 'old-key', openRouterModel: '' } }]);
    await page.evaluate(() => { window.browser.runtime.sendMessage = async message => {
      window.messages.push(message);
      return { ok: true, result: { lookup: true, export: false, dictionariesAvailable: false, translationConfigured: false, dictionary: { name: '', count: 0 }, warning: 'AnkiConnect: connection refused' } };
    }; });
    await page.getByRole('button', { name: 'Check services', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'AnkiConnect: connection refused' }).waitFor();
    assert.equal(await page.locator('#status').textContent(), 'AnkiConnect: connection refused');
  } finally { await browser.close(); }
});


test('settings page shares appearance persistence, language and originating player tab', async () => {
  const { browser, page } = await launch();
  try {
    await page.goto('http://options.test/options.html?tab=7');
    const size = page.getByLabel('Subtitle Size value', { exact: true });
    await size.fill('45');
    await page.waitForFunction(() => window.saved.subtitleAppearance?.size === 45);
    assert.match(await page.locator('#appearance-site').textContent(), /video.example.test/);
    assert.equal(await page.locator('#subtitle-settings').count(), 0, 'appearance editor is part of the settings page, not an iframe');
    await page.locator('#site-appearance').check();
    await size.fill('55');
    await page.waitForFunction(() => window.saved.subtitleAppearanceSites?.['video.example.test']?.size === 55);
    assert.equal(await page.evaluate(() => window.saved.subtitleAppearance.size), 45, 'site styling does not overwrite global appearance');
    const editorBounds = await page.locator('#appearance-panel').boundingBox();
    assert.ok(editorBounds.width > 700, 'appearance editor uses the settings content width');
    const language = page.getByLabel('Extension language');
    const deck = page.getByLabel('Deck');
    const model = page.getByLabel('Model IDs');
    await deck.fill('Unsaved deck');
    await model.fill('temporary/model');
    const pageUrl = page.url();
    await language.selectOption('ru');
    await page.getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor();
    await page.getByRole('status').filter({ hasText: 'Язык сохранён.' }).waitFor();
    const russianNav = page.getByRole('navigation', { name: 'Разделы настроек' });
    assert.deepEqual(await russianNav.getByRole('link').allTextContents(), ['Общие', 'Сочетания клавиш', 'Внешний вид', 'Словари', 'Anki', 'Сервисы']);
    assert.equal(await page.getByRole('heading', { name: 'Словари', exact: true }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: 'Сервисы', exact: true }).count(), 1);
    assert.equal(await page.getByLabel('API-ключ').count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Сохранить настройки', exact: true }).count(), 1);
    assert.equal(page.url(), pageUrl, 'language change does not reload the settings page');
    assert.equal(await page.locator('#anki-deck').inputValue(), 'Unsaved deck');
    assert.equal(await page.locator('#openrouter-model').inputValue(), 'temporary/model');
    assert.equal(await page.evaluate(() => window.saved.settingsLanguage), 'ru');
    await page.reload();
    await page.getByRole('heading', { name: 'Настройки Subplayer', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Язык расширения').inputValue(), 'ru');
    assert.equal(await page.locator('#appearance-size-value').inputValue(), '55');
    assert.equal(await page.getByLabel('API-ключ').inputValue(), 'old-key');
    assert.equal(await page.getByLabel('Колода').inputValue(), 'My Deck');
  } finally { await browser.close(); }
});


test('Anki modes, field overrides, prompts and specialist models survive a reload', async () => {
  const { browser, page } = await launch();
  try {
    assert.equal(await page.locator('#shortcuts kbd').count(), 17);
    assert.equal(await page.locator('[data-command="toggle-transcript-alt"]').textContent(), 'Ctrl+Shift+7');
    assert.equal(await page.locator('#shortcuts kbd', { hasText: 'Alt+Shift+T' }).count(), 1);
    assert.deepEqual(await page.locator('#anki-mode option').evaluateAll(items => items.map(i => i.value)), ['dialog','last','select','export','none']);
    await page.locator('#anki-mode').selectOption('select');
    await page.locator('#auto-tags').uncheck();
    await page.getByText('Field mapping', { exact: true }).click();
    await page.getByLabel('Expression', { exact: true }).fill('Front');
    await page.getByLabel('ExpressionAudio', { exact: true }).fill('');
    await page.locator('#model-options summary').click();
    await page.locator('[name=grammarPrompt]').fill('Объясняй кратко.');
    await page.locator('[name=phraseModels]').fill('custom/model');
    await page.locator('#settings-form [type=submit]').click();
    await page.waitForFunction(() => saved.enghelperSettings.ankiMode === 'select');
    await page.reload();
    await page.waitForFunction(() => !document.querySelector('#settings-fields').disabled);
    assert.equal(await page.locator('#auto-tags').isChecked(), false);
    assert.equal(await page.locator('[name=grammarPrompt]').inputValue(), 'Объясняй кратко.');
    assert.equal(await page.locator('[name=phraseModels]').inputValue(), 'custom/model');
    assert.deepEqual(await page.evaluate(() => saved.enghelperSettings.ankiFields), { Expression: 'Front', ExpressionAudio: '' });
  } finally { await browser.close(); }
});

test('settings sidebar navigates all six sections with keyboard, scroll tracking and deep links', async () => {
  const { browser, page } = await launch();
  try {
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    assert.deepEqual(await nav.getByRole('link').allTextContents(), ['General', 'Shortcuts', 'Appearance', 'Dictionaries', 'Anki', 'Services']);
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    for (const name of ['General', 'Shortcuts', 'Appearance', 'Dictionaries', 'Anki', 'Services']) {
      const link = nav.getByRole('link', { name, exact: true });
      await link.focus();
      await link.press('Enter');
      await page.waitForFunction(id => location.hash === '#' + id && document.querySelector('.sidebar a[aria-current]')?.hash === '#' + id, name.toLowerCase());
      const section = page.locator('#' + name.toLowerCase());
      const bounds = await section.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y < 300, `${name} is brought into view`);
      assert.equal(await nav.isVisible(), true);
    }
    await page.locator('#dictionaries').evaluate(section => section.scrollIntoView());
    await page.waitForFunction(() => document.querySelector('.sidebar a[aria-current]')?.hash === '#dictionaries');
    await page.goto('http://options.test/options.html?tab=7#anki');
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.sidebar a[aria-current]')?.hash === '#anki');
    assert.equal(new URL(page.url()).searchParams.get('tab'), '7');
    assert.match(await page.locator('#appearance-site').textContent(), /video.example.test/, 'appearance editor uses the originating player tab');
    await page.getByLabel('Deck').fill('Unsaved deck');
    await nav.getByRole('link', { name: 'Services', exact: true }).click();
    await nav.getByRole('link', { name: 'Anki', exact: true }).click();
    assert.equal(await page.getByLabel('Deck').inputValue(), 'Unsaved deck', 'section navigation does not reload or discard edits');
  } finally { await browser.close(); }
});

test('Dictionaries and Anki navigation does not jump to Services in tall windows', async () => {
  const { browser, page } = await launch();
  try {
    await page.locator('#appearance-size-value').waitFor();
    for (const height of [720, 1080, 1440]) {
      await page.setViewportSize({ width: 1280, height });
      for (const id of ['dictionaries', 'anki', 'services']) {
        await page.locator(`.sidebar a[href="#${id}"]`).click();
        await page.waitForFunction(id => location.hash === '#' + id && document.querySelector('.sidebar a[aria-current]')?.hash === '#' + id, id);
        assert.ok(Math.abs((await page.locator('#' + id).boundingBox()).y - 20) < 2, `${id} aligns with the top scroll margin at ${height}px`);
      }
    }
    for (const id of ['dictionaries', 'anki']) {
      await page.goto(`http://options.test/options.html?tab=7#${id}`);
      await page.locator('#appearance-size-value').waitFor();
      await page.waitForFunction(id => document.querySelector('.sidebar a[aria-current]')?.hash === '#' + id, id);
      assert.ok(Math.abs((await page.locator('#' + id).boundingBox()).y - 20) < 2, `${id} deep link aligns in a tall window`);
    }
  } finally { await browser.close(); }
});

test('settings cards share the Typography background, blue accents and aligned fields without an active sidebar stripe', async () => {
  const { browser, page } = await launch();
  try {
    await page.locator('#appearance-size').waitFor();
    await page.locator('.sidebar a[href="#appearance"]').click();
    await page.locator('#profile-tools summary').click();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 740 });
      const layout = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const css = selector => getComputedStyle(document.querySelector(selector));
        const card = rect('.appearance-settings');
        return {
          backgrounds: [...document.querySelectorAll('#general, #shortcuts, .appearance-settings, .preview-card, .appearance-editor .group, #dictionaries, #anki, #services')]
            .map(element => getComputedStyle(element).backgroundColor),
          inset: [rect('#appearance-heading').left - card.left, card.right - rect('#reset').right],
          accent: css('#auto-tags').accentColor,
          stripe: css('.sidebar a[aria-current]').borderLeftWidth,
          overflow: document.documentElement.scrollWidth > innerWidth,
          fields: ['profile-mode', 'dictionary-type', 'dictionary-file'].map(id => {
            const field = rect('#' + id), label = rect(`label[for="${id}"]`);
            return { centerOffset: field.top + field.height / 2 - label.top - label.height / 2, right: field.right };
          })
        };
      });
      assert.deepEqual([...new Set(layout.backgrounds)], ['rgb(21, 20, 25)']);
      assert.ok(layout.inset.every(inset => inset >= 12));
      assert.equal(layout.accent, 'rgb(78, 135, 173)');
      assert.equal(layout.stripe, '0px');
      assert.equal(layout.overflow, false);
      if (width > 540) assert.ok(layout.fields.every(field => Math.abs(field.centerOffset) < 2 && field.right === layout.fields[0].right));
    }
  } finally { await browser.close(); }
});

test('settings use compact rows with a right-side preview that follows document scrolling', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    const controls = await page.locator('.appearance-editor .appearance').boundingBox();
    const preview = await page.locator('.preview-card').boundingBox();
    assert.ok(preview.x >= controls.x + controls.width, 'preview sits to the right of settings');
    assert.ok(Math.abs(preview.y - controls.y) < 2, 'preview and settings start on the same row');
    assert.ok(controls.width >= 500 && controls.width <= 760, 'settings use a compact readable column');
    const field = page.locator('.field').filter({ has: page.locator('#appearance-size') });
    assert.ok((await field.boundingBox()).height <= 50, 'settings rows have compact spacing');
    assert.ok((await page.locator('.sidebar').boundingBox()).width <= 210, 'sidebar leaves room for settings');
    const label = await page.locator('label[for="settings-language"]').boundingBox();
    const select = await page.locator('#settings-language').boundingBox();
    assert.ok(select.x > label.x && Math.abs(select.y + select.height / 2 - label.y - label.height / 2) < 2, 'general setting label and control share a row');
    assert.equal(await page.locator('.preview-card').evaluate(element => getComputedStyle(element).position), 'static');
    assert.equal(await page.locator('.save-bar').evaluate(element => getComputedStyle(element).position), 'static');
    for (const width of [1440, 1280, 1120, 1100, 1024, 900, 820, 800, 540, 390, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.waitForFunction(() => {
        const reference = document.querySelector('.appearance-editor .appearance').getBoundingClientRect();
        return ['header', '#general', '#dictionaries', '#settings-form', '#anki', '#services'].every(selector => {
          const bounds = document.querySelector(selector).getBoundingClientRect();
          return Math.abs(bounds.left - reference.left) < 1 && Math.abs(bounds.right - reference.right) < 1;
        });
      });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no horizontal overflow at ${width}px`);
      const bounds = await page.locator('#appearance-size-value').boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, `controls fit at ${width}px`);
    }
    const mobileControls = await page.locator('.appearance-editor .appearance').boundingBox();
    const mobilePreview = await page.locator('.preview-card').boundingBox();
    assert.ok(mobilePreview.y >= mobileControls.y + mobileControls.height, 'preview stacks below controls in narrow windows');
  } finally { await browser.close(); }
});

test('settings keep short controls compact while giving sliders and long content more room', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    await page.locator('#appearance-secondaryLanguage').selectOption('auto');
    await page.locator('[data-secondary-appearance] .color-swatch').first().waitFor();
    for (const language of ['en', 'ru']) {
      await page.locator('#settings-language').selectOption(language);
      for (const width of [1440, 1280, 1100, 820, 540, 390, 320]) {
        await page.setViewportSize({ width, height: 740 });
        const layout = await page.evaluate(() => {
          const bounds = element => {
            const { left, right, width } = element.getBoundingClientRect();
            return { left, right, width };
          };
          return {
            choices: [...document.querySelectorAll('#general > select, #services > select, #anki > input, #services > input')].map(element => ({
              ...bounds(element),
              kind: ['settings-language', 'transcript-placement', 'translation-provider'].includes(element.id) ? 'short' : 'long'
            })),
            fields: [...document.querySelectorAll('.appearance-editor .field:not(.toggle) > .field-control')].map(element => ({
              ...bounds(element),
              labelRight: element.previousElementSibling.getBoundingClientRect().right,
              labelBottom: element.previousElementSibling.getBoundingClientRect().bottom,
              top: element.getBoundingClientRect().top,
              kind: element.querySelector('input[type=range]') ? 'range' : element.querySelector('input[type=text]:not(.color-hex), #appearance-secondaryLanguage') ? 'long' : 'short',
              hexFits: !element.querySelector('.color-hex') || element.querySelector('.color-hex').clientWidth >= 60,
              rangeFits: !element.querySelector('[type=range]') || element.querySelector('[type=range]').getBoundingClientRect().width >= 160
            })),
            dictionary: bounds(document.querySelector('#dictionary-type')),
            overflow: document.documentElement.scrollWidth > innerWidth
          };
        });
        assert.equal(layout.overflow, false, `${language}: no overflow at ${width}px`);
        for (const control of [...layout.choices, ...layout.fields]) {
          const [min, max] = control.kind === 'long' ? [240, 280] : control.kind === 'range' ? [240, 240] : [140, 140];
          assert.ok(control.width >= min && control.width <= max, `${language}: ${control.kind} control width at ${width}px (${control.width}px)`);
          assert.ok(control.left >= 0 && control.right <= width, `${language}: control stays within ${width}px viewport`);
        }
        for (const field of layout.fields) {
          const peer = layout.fields.find(other => other.kind === field.kind);
          assert.ok(Math.abs(field.left - peer.left) < 1 && Math.abs(field.right - layout.fields[0].right) < 1, `${language}: same-size controls align and all right edges match at ${width}px`);
          assert.ok(field.labelRight <= field.left || field.labelBottom <= field.top, `${language}: label does not overlap control at ${width}px`);
          assert.ok(field.hexFits && field.rangeFits, `${language}: HEX and range remain usable at ${width}px`);
        }
        assert.ok(layout.dictionary.width >= 240 && layout.dictionary.width <= 280, 'long dictionary choices have more room');
        assert.ok(layout.dictionary.left >= 0 && layout.dictionary.right <= width, 'dictionary choice fits the viewport');
      }
    }
    await page.locator('#appearance-color').fill('#123abc');
    await page.waitForFunction(() => saved.subtitleAppearance?.color === '#123abc');
    await page.reload();
    await page.locator('#appearance-color').waitFor();
    assert.equal(await page.locator('#appearance-color').inputValue(), '#123abc', 'compact HEX control remains editable and persists');
  } finally { await browser.close(); }
});

test('long settings values and pointer/keyboard slider edits persist after reload', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    await page.setViewportSize({ width: 320, height: 740 });
    const values = {
      'API URL': 'https://translation.example.test/openai-compatible/v1/chat/completions',
      'API key': 'thk_long_credential_used_only_by_the_local_test',
      'Model IDs': 'provider/long-model-name;another-provider/backup-model',
      'Deck': 'Languages::English::Sentences from long-running series',
      'Note type': 'Sentence mining with pictures and captured video audio'
    };
    for (const [label, value] of Object.entries(values)) await page.getByLabel(label, { exact: true }).fill(value);
    await page.getByLabel('Configuration name', { exact: true }).fill('Translation profile with a long descriptive name');
    await page.getByRole('button', { name: 'Save new configuration', exact: true }).click();
    await page.locator('#status').filter({ hasText: 'Configuration saved.' }).waitFor();
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.locator('#status').filter({ hasText: 'Settings saved.' }).waitFor();
    const font = '"Noto Sans Display", "DejaVu Sans", sans-serif';
    await page.locator('#appearance-fontFamily').fill(font);
    await page.waitForFunction(font => saved.subtitleAppearance?.fontFamily === font, font);
    const slider = page.locator('#appearance-size');
    const bounds = await slider.boundingBox();
    await slider.click({ position: { x: bounds.width * .75, y: bounds.height / 2 } });
    const pointedValue = Number(await slider.inputValue());
    assert.ok(pointedValue > 50, 'pointer uses the full enlarged track');
    await slider.press('ArrowLeft');
    const size = pointedValue - 1;
    assert.equal(Number(await slider.inputValue()), size, 'keyboard still adjusts by one step');
    await page.waitForFunction(size => saved.subtitleAppearance?.size === size, size);
    await page.reload();
    await page.locator('#appearance-size').waitFor();
    for (const [label, value] of Object.entries(values)) assert.equal(await page.getByLabel(label, { exact: true }).inputValue(), value);
    assert.match(await page.locator('#service-profile option:checked').textContent(), /Translation profile with a long descriptive name/);
    assert.equal(await page.locator('#appearance-fontFamily').inputValue(), font);
    assert.equal(Number(await page.locator('#appearance-size').inputValue()), size);
  } finally { await browser.close(); }
});

test('settings navigation stays reachable in narrow windows without horizontal overflow', async () => {
  const { browser, page } = await launch();
  try {
    await page.setViewportSize({ width: 390, height: 740 });
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    await nav.getByRole('link', { name: 'Dictionaries', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.sidebar a[aria-current]')?.hash === '#dictionaries');
    const navBounds = await nav.boundingBox();
    const sectionBounds = await page.locator('#dictionaries').boundingBox();
    assert.ok(navBounds.y >= 0 && navBounds.y < 30, 'navigation stays at the top on mobile');
    assert.ok(sectionBounds.y >= navBounds.y + navBounds.height, 'target is not covered by the sticky navigation');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await nav.getByRole('link', { name: 'General', exact: true }).click();
    assert.ok((await page.getByLabel('Extension language').boundingBox()).y < 740);
  } finally { await browser.close(); }
});


test('Check services uses unsaved API fields, waits for the stream and reports availability and errors', async () => {
  const { browser, page } = await launch();
  try {
    await page.getByLabel('Provider', { exact: true }).selectOption('tokenharbor');
    await page.getByLabel('API key').fill('thk_unsaved');
    await page.getByLabel('Model IDs').fill('qwen3.7-max');
    await page.evaluate(() => {
      window.browser.runtime.sendMessage = message => {
        window.messages.push(message);
        return new Promise(resolve => { window.finishCheck = resolve; });
      };
    });
    const button = page.getByRole('button', { name: 'Check services', exact: true });
    await button.click();
    await page.waitForFunction(() => !!window.finishCheck);
    assert.equal(await button.isDisabled(), true);
    assert.equal(await page.locator('#status').textContent(), 'Checking connection…');
    assert.deepEqual(await page.evaluate(() => messages.at(-1)), { action: 'status', checkTranslation: true, translationSettings: { translationUrl: 'https://tokenharbor.ai/v1', openRouterKey: 'thk_unsaved', openRouterModel: 'qwen3.7-max' } });
    assert.equal(await page.evaluate(() => saved.enghelperSettings.openRouterKey), 'old-key');
    await page.evaluate(() => finishCheck({ ok: true, result: { export: true, dictionary: { count: 2 }, translationConfigured: true, translationAvailable: true } }));
    await page.locator('#status').filter({ hasText: 'All services OK.' }).waitFor();
    assert.equal(await button.isEnabled(), true);
    assert.equal(await page.locator('#status').getAttribute('data-severity'), 'info');
    await button.click();
    await page.waitForFunction(() => messages.length === 2);
    await page.evaluate(() => finishCheck({ ok: true, result: { export: true, dictionary: { count: 2 }, translationConfigured: true, translationAvailable: false, warning: 'Translation API: quota exceeded' } }));
    await page.locator('#status').filter({ hasText: 'Translation API: quota exceeded' }).waitFor();
    assert.doesNotMatch(await page.locator('#status').textContent(), /translation: unavailable/);
    assert.equal(await button.isEnabled(), true);
    assert.equal(await page.locator('#status').getAttribute('data-severity'), 'warning');
    await page.getByLabel('Extension language').selectOption('ru');
    await page.getByRole('button', { name: 'Проверить сервисы', exact: true }).click();
    await page.waitForFunction(() => messages.length === 3);
    await page.evaluate(() => finishCheck({ ok: true, result: { export: true, dictionary: { count: 2 }, translationConfigured: true, translationAvailable: true } }));
    await page.locator('#status').filter({ hasText: 'Все сервисы работают.' }).waitFor();
    await page.getByRole('button', { name: 'Проверить сервисы', exact: true }).click();
    await page.waitForFunction(() => messages.length === 4);
    await page.evaluate(() => finishCheck({ ok: true, result: { export: false, dictionary: { count: 0 }, translationConfigured: false, translationAvailable: null, warning: 'AnkiConnect: NetworkError' } }));
    await page.locator('#status').filter({ hasText: 'AnkiConnect: NetworkError' }).waitFor();
    assert.doesNotMatch(await page.locator('#status').textContent(), /unavailable|entries|not configured/i);
    assert.equal(await page.locator('#status').getAttribute('data-severity'), 'warning');
    assert.doesNotMatch(await page.locator('#status').textContent(), /thk_unsaved/);
  } finally { await browser.close(); }
});
