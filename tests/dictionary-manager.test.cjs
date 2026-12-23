const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { chromium, firefox } = require('playwright');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}
async function setup(browser) {
  const page = await browser.newPage();
  await page.route('http://manager.test/**', async route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    await route.fulfill({ body: path ? await fs.readFile('extension/' + path) : '<!doctype html><html lang="en" data-subplayer-ui="page"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="shared.css"><link rel="stylesheet" href="options.css"><link rel="stylesheet" href="dictionary-manager.css"><body><button id="manage-dictionaries">Manage dictionaries</button></body></html>', contentType: path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html' });
  });
  await page.addInitScript(() => {
    window.saved = {};
    window.browser = { storage: { local: {
      get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, window.saved[key]])),
      set: async values => Object.assign(window.saved, values)
    } } };
  });
  await page.goto('http://manager.test/');
  await load(page);
  return page;
}
async function load(page) {
  for (const script of ['freedict', 'enghelper', 'dictionary', 'dictionary-manager']) await page.addScriptTag({ path: `extension/${script}.js` });
}
async function seed(page) {
  await page.evaluate(async () => {
    const D = SubplayerDictionary;
    await D.importEngHelperFiles([
      new File(['book\tnoun\t\t\t\tbooks\tvolume\t\tA work.\nbook\tverb\t\t\t\tbooking\treserve\t\tTo reserve.\nbooked\tverb\tbook\tsimple past of book\t\t\t\t\t\nzebra\tnoun\t\t\t\t\t\t\tAn animal.\n'], 'wiktionary.tsv'),
      new File(['book\tnoun\tA simple book.\tRead a book.\nbook\tverb\tTo reserve.\tI book a room.\nzebra\tnoun\tAn animal.\tA zebra walks.\n'], 'simple.tsv'),
      new File(['book\tnoun\tA1\nzebra\tnoun\tB1\n'], 'cefr.tsv'),
      new File(['book\t1\nzebra\t100\n'], 'frequency.tsv')
    ]);
    await D.importFile(new File(['[{"word":"local","definition":"Legacy JSON","forms":["locals"]}]'], 'legacy.json'));
  });
}

test('grouped sources migrate legacy dictionaries, preserve POS/lemmas, prioritize and fall back, persist, and clear', async () => {
  const browser = await launch();
  try {
    const page = await setup(browser);
    await seed(page);
    assert.equal((await page.evaluate(() => SubplayerDictionary.listSources())).length, 5);
    const high = await page.evaluate(() => SubplayerDictionary.importSource([new File(['book\tnoun\tNew definition.\tNew example.\n'], 'new.tsv')], 'simple', 'Preferred simple'));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'New definition.');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('zebra', 'a zebra'))).example, 'A zebra walks.');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('locals'))).definition, 'Legacy JSON');
    const inflected = await page.evaluate(() => SubplayerDictionary.lookup('booked', 'they booked'));
    assert.equal(inflected.lemma, 'book');
    assert.equal(inflected.pos, 'verb');
    assert.equal(inflected.definition, 'To reserve.', 'lower-priority matching POS is used when preferred source only contains a noun');
    const cefr = await page.evaluate(() => SubplayerDictionary.importSource([new File(['book\tnoun\tC1\n'], 'preferred.tsv')], 'cefr'));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('booked', 'they booked'))).level, 'C1', 'CEFR fallback uses the preferred source when no source has the requested POS');
    await page.evaluate(id => SubplayerDictionary.removeSource(id), cefr);
    await page.evaluate(id => SubplayerDictionary.updateSource(id, { enabled: false }), high);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'A simple book.');
    const low = await page.evaluate(() => SubplayerDictionary.importSource([new File(['book\tnoun\tOther source.\tOther example.\n'], 'other.tsv')], 'simple'));
    await page.evaluate(id => SubplayerDictionary.updateSource(id, { enabled: true, priority: 100 }), high);
    await page.reload(); await load(page);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'New definition.');
    await page.evaluate(id => SubplayerDictionary.updateSource(id, { priority: 200 }), low);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'Other source.');
    const before = await page.evaluate(() => window.saved.dictionaryRevision);
    await assert.rejects(() => page.evaluate(() => SubplayerDictionary.importSource([new File(['bad'], 'bad.tsv')], 'simple')), /malformed/);
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), before);
    assert.equal((await page.evaluate(() => SubplayerDictionary.listSources())).length, 7);
    await page.evaluate(id => SubplayerDictionary.removeSource(id), low);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'New definition.');
    await page.evaluate(() => SubplayerDictionary.importFiles([new File(['book\tnoun\tLegacy replacement.\tLegacy example.\n'], 'replacement.tsv')], 'simple'));
    assert.equal((await page.evaluate(() => SubplayerDictionary.listSources())).length, 6, 'legacy typed import replaces only legacy source');
    await page.evaluate(id => SubplayerDictionary.removeSource(id), high);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'Legacy replacement.');
    await page.evaluate(() => SubplayerDictionary.updateSource('legacy:simple', { enabled: false }));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, '');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).glosses[0], 'A work.');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).level, 'A1');
    await page.evaluate(() => SubplayerDictionary.clear());
    assert.deepEqual(await page.evaluate(() => SubplayerDictionary.status()), { name: '', count: 0 });
    assert.deepEqual(await page.evaluate(() => SubplayerDictionary.listSources()), []);
    assert.equal(await page.evaluate(() => SubplayerDictionary.lookup('book')), null);
    assert.equal(await page.evaluate(() => new Promise(resolve => {
      const request = indexedDB.open('subplayer-dictionary', 1);
      request.onsuccess = () => { const db = request.result, tx = db.transaction('meta'), keys = tx.objectStore('meta').getAllKeys(); tx.oncomplete = () => { resolve(keys.result.length); db.close(); }; };
    })), 0, 'clear deletes source blobs as well as descriptors');
  } finally { await browser.close(); }
});

test('custom sources merge missing fields, preserve forms and native metadata, and reject stale concurrent edits', async () => {
  const browser = await launch();
  try {
    const page = await setup(browser); await seed(page);
    const id = await page.evaluate(() => SubplayerDictionary.importSource([new File(['[{"word":"book","translation":"моя книга","forms":["booklets"]}]'], 'mine.json')], 'custom', '<script>safe</script>'));
    let book = await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'));
    assert.equal(book.translation, 'моя книга'); assert.equal(book.definition, 'A simple book.'); assert.equal(book.example, 'Read a book.');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('booklets'))).translation, 'моя книга');
    const results = await page.evaluate(id => Promise.allSettled([
      SubplayerDictionary.updateSource(id, { priority: 3 }), SubplayerDictionary.updateSource(id, { priority: 4 })
    ]).then(results => results.map(result => ({ status: result.status, reason: result.reason?.message }))), id);
    assert.ok(results.some(result => result.status === 'fulfilled'));
    assert.ok(results.every(result => result.status === 'fulfilled' || /another tab/.test(result.reason)));
    await page.evaluate(id => SubplayerDictionary.updateSource(id, { enabled: false }), id);
    book = await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'));
    assert.equal(book.translation, ''); assert.equal(book.definition, 'A simple book.');
    await assert.rejects(() => page.evaluate(id => SubplayerDictionary.updateSource(id, { priority: 1.5 }), id), /priority/);
    await page.evaluate(() => SubplayerDictionary.importSource([new File(['[{"word":"zebra","forms":["alias"]},{"word":"alpha","forms":["alias"]}]'], 'aliases.json')], 'custom'));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('alias'))).word, 'alpha', 'ambiguous aliases retain IndexedDB alphabetical headword precedence');
    await page.evaluate(id => SubplayerDictionary.removeSource(id), id);
    await page.evaluate(() => SubplayerDictionary.importFile(new File(['[{"word":"local","definition":"Replaced legacy"}]'], 'new.json')));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('local'))).definition, 'Replaced legacy');
  } finally { await browser.close(); }
});

test('managed restore replaces default text sources, retains independent sources and audio, and is atomic on cancel', async () => {
  const browser = await launch();
  try {
    const page = await setup(browser); await seed(page);
    await page.evaluate(async () => {
      await SubplayerDictionary.importSource([new File(['book\tnoun\tIndependent definition.\tExample.\n'], 'mine.tsv')], 'simple');
      await SubplayerDictionary.importSource([new File(['book\thttps://upload.wikimedia.org/wikipedia/commons/a/a1/mine.mp3\n'], 'audio.tsv')], 'audio');
      window.SubplayerDictionaryInstaller = { download: async () => {
        const bytes = new TextEncoder().encode('<div>A book.<ol><li><div>книга</div></li></ol></div>');
        const idx = new Uint8Array(13); idx.set(new TextEncoder().encode('book')); new DataView(idx.buffer).setUint32(9, bytes.length);
        return [new File([`StarDict's dict ifo file\nversion=2.4.2\nbookname=Fixture\nwordcount=1\nidxfilesize=13\nsametypesequence=h\n`], 'eng-rus.ifo'), new File([idx], 'eng-rus.idx'), new File([bytes], 'eng-rus.dict'),
          new File(['book\tnoun\t\t\t\t\tvolume\t\tRestored gloss.\n'], 'wiktionary.tsv'), new File(['book\tnoun\tRestored definition.\tRestored example.\n'], 'simple.tsv'), new File(['book\tnoun\tA1\n'], 'cefr.tsv'), new File(['book\t1\n'], 'frequency.tsv')];
      } };
    });
    const before = await page.evaluate(() => window.saved.dictionaryRevision);
    await assert.rejects(() => page.evaluate(() => { const controller = new AbortController(); controller.abort(); return SubplayerDictionary.installDefaults(undefined, controller.signal); }), /abort/i);
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), before);
    await page.evaluate(() => SubplayerDictionary.installDefaults());
    let book = await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'));
    assert.equal(book.definition, 'Independent definition.'); assert.equal(book.translation, 'книга'); assert.match(book.audioUrl, /mine\.mp3$/);
    assert.equal(await page.evaluate(() => SubplayerDictionary.lookup('local')), null);
    assert.equal((await page.evaluate(() => SubplayerDictionary.listSources())).length, 7);
    await page.evaluate(async () => { const sources = await SubplayerDictionary.listSources(); await SubplayerDictionary.removeSource(sources.find(source => source.type === 'simple' && source.id.startsWith('import:')).id); });
    book = await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'));
    assert.equal(book.definition, 'Restored definition.');
    await page.reload(); await load(page);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).translation, 'книга');
  } finally { await browser.close(); }
});

test('real options manager refreshes dictionary status and clears disabled sources', async () => {
  const browser = await launch();
  try {
    const page = await setup(browser);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://manager.test/options.html');
    await page.locator('#dictionary-status').filter({ hasText: 'No dictionary imported.' }).waitFor();
    await page.locator('#manage-dictionaries').click();
    await page.locator('#dictionary-manager fieldset:not([disabled])').waitFor();
    await page.locator('#manager-dictionary-files').setInputFiles({ name: 'words.json', mimeType: 'application/json', buffer: Buffer.from('[{"word":"book","definition":"Options import"}]') });
    await page.getByRole('button', { name: 'Import source', exact: true }).click();
    await page.locator('#dictionary-status').filter({ hasText: 'Dictionaries: 1 entries' }).waitFor();
    await page.getByRole('checkbox', { name: 'Enabled: words.json', exact: true }).uncheck();
    await page.locator('#dictionary-status').filter({ hasText: 'Installed dictionaries are disabled.' }).waitFor();
    assert.equal(await page.evaluate(() => SubplayerDictionary.lookup('book')), null);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('#clear-dictionary').isEnabled(), true);
    await page.locator('#clear-dictionary').click();
    await page.locator('#dictionary-status').filter({ hasText: 'No dictionary imported.' }).waitFor();
    assert.deepEqual(await page.evaluate(() => SubplayerDictionary.listSources()), []);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('manager dialog imports independent groups, toggles, reorders, deletes, localizes and fits narrow screens', async () => {
  const browser = await launch();
  try {
    const page = await setup(browser); await seed(page);
    await page.getByRole('button', { name: 'Manage dictionaries', exact: true }).click();
    await page.locator('#dictionary-manager fieldset:not([disabled])').waitFor();
    assert.equal(await page.locator('.dictionary-manager-group').count(), 5);
    await page.locator('#manager-dictionary-type').selectOption('custom');
    await page.locator('#manager-dictionary-name').fill('<b>My source</b>');
    await page.locator('#manager-dictionary-files').setInputFiles({ name: 'words.json', mimeType: 'application/json', buffer: Buffer.from('[{"word":"book","definition":"UI imported"}]') });
    await page.getByRole('button', { name: 'Import source', exact: true }).click();
    await page.locator('.dictionary-manager-message').filter({ hasText: 'Imported.' }).waitFor();
    assert.equal(await page.locator('.dictionary-source-info strong').filter({ hasText: '<b>My source</b>' }).count(), 1);
    assert.equal(await page.locator('.dictionary-source-info b').count(), 0);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book'))).definition, 'UI imported');
    await page.getByRole('checkbox', { name: 'Enabled: <b>My source</b>', exact: true }).uncheck();
    await page.locator('.dictionary-manager-message').filter({ hasText: 'Saved.' }).waitFor();
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'A simple book.');
    await page.getByRole('spinbutton', { name: 'Priority: <b>My source</b>', exact: true }).fill('25');
    await page.getByRole('spinbutton', { name: 'Priority: <b>My source</b>', exact: true }).press('Tab');
    await page.waitForFunction(async () => (await SubplayerDictionary.listSources()).find(source => source.name === '<b>My source</b>').priority === 25);
    await page.locator('#manager-dictionary-files').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('bad') });
    await page.getByRole('button', { name: 'Import source', exact: true }).click();
    await page.locator('.dictionary-manager-message.error').waitFor();
    assert.equal(await page.locator('.dictionary-manager-message').getAttribute('role'), 'alert');
    assert.equal(await page.locator('.dictionary-manager-message').getAttribute('data-label'), 'Error');
    assert.equal((await page.evaluate(() => SubplayerDictionary.listSources())).length, 6);
    await page.setViewportSize({ width: 360, height: 640 });
    assert.equal(await page.locator('#dictionary-manager').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.evaluate(() => { document.documentElement.lang = 'ru'; window.dispatchEvent(new CustomEvent('subplayer-language-change')); });
    await page.getByRole('heading', { name: 'Менеджер словарей', exact: true }).waitFor();
    assert.equal(await page.locator('.dictionary-manager-message').getAttribute('data-label'), 'Ошибка');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Удалить: <b>My source</b>', exact: true }).click();
    await page.waitForFunction(async () => (await SubplayerDictionary.listSources()).length === 5);
    await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
    assert.equal(await page.locator('#manage-dictionaries').evaluate(element => element === document.activeElement), true);
    await page.getByRole('button', { name: 'Manage dictionaries', exact: true }).click();
    await page.locator('#dictionary-manager fieldset:not([disabled])').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#dictionary-manager').evaluate(element => element.open), false);
  } finally { await browser.close(); }
});
