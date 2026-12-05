const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}

test('dictionary IndexedDB imports persist, reject malformed replacements atomically, resolve forms, and clear', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.route('http://dictionary.test/**', async route => {
      await route.fulfill({ body: '<!doctype html><title>Dictionary test</title>', contentType: 'text/html' });
    });
    await page.addInitScript(() => {
      window.saved = JSON.parse(sessionStorage.getItem('saved') || '{}');
      window.browser = { storage: { local: {
        get: async () => structuredClone(window.saved),
        set: async values => { Object.assign(window.saved, structuredClone(values)); sessionStorage.setItem('saved', JSON.stringify(window.saved)); }
      } } };
    });
    await page.goto('http://dictionary.test/');
    await page.addScriptTag({ path: 'extension/dictionary.js' });
    await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase('subplayer-dictionary');
      request.onsuccess = resolve; request.onerror = () => reject(request.error);
    }));
    await page.reload();
    await page.addScriptTag({ path: 'extension/dictionary.js' });

    const importedJson = await page.evaluate(async () => {
      return SubplayerDictionary.importFile(new File([JSON.stringify([
        { word: 'Caterpillar', definition: 'A larva', forms: ['caterpillars', 'larva'] }
      ])], 'english.json', { type: 'application/json' }));
    });
    assert.deepEqual(importedJson, { name: 'english.json', count: 1 });
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('CATERPILLARS'))).word, 'Caterpillar');
    const revisionAfterJson = await page.evaluate(() => window.saved.dictionaryRevision);
    assert.ok(revisionAfterJson);

    const failed = await page.evaluate(async () => {
      try {
        await SubplayerDictionary.importFile(new File(['word\ndefinition\n'], 'bad.json'));
        return '';
      } catch (error) { return error.message; }
    });
    assert.match(failed, /JSON|array|Unexpected/);
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).name, 'english.json');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('caterpillar'))).definition, 'A larva');
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revisionAfterJson);

    await page.evaluate(async () => SubplayerDictionary.importFile(new File([
      'word\tdefinition\tforms\nwalk\tmove on foot\twalked|walking\n'
    ], 'verbs.tsv')));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('walked'))).word, 'walk');
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).name, 'verbs.tsv');

    await page.reload();
    await page.addScriptTag({ path: 'extension/dictionary.js' });
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).count, 1);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('walking'))).definition, 'move on foot');

    assert.deepEqual(await page.evaluate(() => SubplayerDictionary.clear()), { name: '', count: 0 });
    assert.deepEqual(await page.evaluate(() => SubplayerDictionary.status()), { name: '', count: 0 });
    assert.equal(await page.evaluate(() => SubplayerDictionary.lookup('walk')), null);
    assert.ok(await page.evaluate(() => window.saved.dictionaryRevision));
  } finally { await browser.close(); }
});
