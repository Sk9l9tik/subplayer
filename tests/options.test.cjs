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
    assert.equal(await page.locator('#dictionary-status').textContent(), 'Starter: 2 entries');
    const privacy = page.locator('#services .help[data-i18n^="The key is stored locally"]');
    assert.match(await privacy.textContent(), /stored locally.*without encryption/i);
    assert.match(await privacy.textContent(), /Only pressing ↻.*word, sentence and recent translations to this API/i);

    await model.fill('provider/model-choice');
    await page.getByLabel('Deck').fill('Mining');
    await page.getByRole('button', { name: 'Save settings', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Settings saved.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.saved.enghelperSettings), {
      translationUrl: 'https://openrouter.ai/api/v1/chat/completions', openRouterKey: 'old-key', openRouterModel: 'provider/model-choice', ankiDeck: 'Mining', ankiModel: 'Basic', ankiKey: 'anki-secret'
    });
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
    await page.getByRole('status').filter({ hasText: 'AnkiConnect: доступен; словарь: 2 записи; перевод: настроен.' }).waitFor();
    await page.locator('#dictionary-file').setInputFiles({ name: 'words.tsv', mimeType: 'text/tab-separated-values', buffer: Buffer.from('word\tdefinition\nhello\tgreeting\n') });
    await page.getByRole('button', { name: 'Импортировать словарь', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Импортировано 3 записи из words.tsv.' }).waitFor();
    assert.equal(page.url(), url);

    await page.getByLabel('Язык расширения').selectOption('en');
    await page.getByRole('heading', { name: 'Dictionaries', exact: true }).waitFor();
    assert.deepEqual(await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link').allTextContents(), ['⚙General', '◐Appearance', '▤Dictionaries', '▣Anki', '⇄Services']);
    assert.equal(await page.getByLabel('Deck').inputValue(), 'Unsaved deck');
    assert.equal(await page.getByLabel('Model IDs').inputValue(), 'temporary/model');
    assert.equal(page.url(), url);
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
    assert.equal(await page.locator('#status').textContent(), 'AnkiConnect: unavailable; dictionary: 0 entries; translation: not configured. Warning: AnkiConnect: connection refused');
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
    assert.deepEqual(await russianNav.getByRole('link').allTextContents(), ['⚙Общие', '◐Внешний вид', '▤Словари', '▣Anki', '⇄Сервисы']);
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


test('settings sidebar navigates all five sections with keyboard, scroll tracking and deep links', async () => {
  const { browser, page } = await launch();
  try {
    const nav = page.getByRole('navigation', { name: 'Settings sections' });
    assert.deepEqual(await nav.getByRole('link').allTextContents(), ['⚙General', '◐Appearance', '▤Dictionaries', '▣Anki', '⇄Services']);
    await page.getByLabel('Subtitle Size value', { exact: true }).waitFor();
    for (const name of ['General', 'Appearance', 'Dictionaries', 'Anki', 'Services']) {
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
