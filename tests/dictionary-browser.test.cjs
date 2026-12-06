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

test('original EngHelper files persist as blobs and replace atomically across pages and formats', async () => {
  const browser = await launch();
  try {
    const context = await browser.newContext();
    await context.route('http://dictionary.test/**', route => route.fulfill({ body: '<!doctype html>', contentType: 'text/html' }));
    await context.addInitScript(() => {
      window.browser = { storage: { local: { set: async () => {} } } };
    });
    async function load(page) {
      await page.goto('http://dictionary.test/');
      for (const script of ['freedict', 'enghelper', 'dictionary']) await page.addScriptTag({ path: `extension/${script}.js` });
    }
    const page = await context.newPage();
    await load(page);
    const meta = await page.evaluate(() => SubplayerDictionary.importEngHelperFiles([
      new File(['book\tnoun\t\t\t\tbooks\tvolume\t\tA written work.\nbook\tverb\t\t\t\tbooking\treserve\t\tTo reserve.\n'], 'wiktionary.tsv'),
      new File(['book\tnoun\tprinted work\tI read a book.\nbook\tverb\tto reserve\tI book a table.\n'], 'simple.tsv'),
      new File(['book\tnoun\tA1\n'], 'cefr.tsv'),
      new File(['book\t1\n'], 'frequency.tsv')
    ]));
    assert.equal(meta.mode, 'enghelper');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'I book a table'))).definition, 'to reserve');
    const second = await context.newPage();
    await load(second);
    assert.equal((await second.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'printed work');
    await page.evaluate(() => SubplayerDictionary.importFile(new File(['[{"word":"book","definition":"JSON replacement"}]'], 'replacement.json')));
    assert.equal((await second.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'JSON replacement');
    await assert.rejects(() => page.evaluate(() => SubplayerDictionary.importEngHelperFiles([
      new File(['invalid'], 'simple.tsv')
    ])), /simple.tsv is empty or malformed/);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book'))).definition, 'JSON replacement');
    await page.evaluate(() => SubplayerDictionary.clear());
    assert.equal(await second.evaluate(() => SubplayerDictionary.lookup('book')), null);
    assert.equal(await second.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('subplayer-dictionary', 1);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('meta');
        const read = tx.objectStore('meta').get('enghelper');
        tx.oncomplete = () => { resolve(read.result === undefined); db.close(); };
        tx.onabort = () => reject(tx.error);
      };
    })), true);
  } finally { await browser.close(); }
});

const archiveFixture = Buffer.from('/Td6WFoAAATm1rRGBMDwAYAgIQEWAAAAAAAAAACtF+PgD/8A6F0AMpuJFXm754wOp0JELFdtC4zSRHd+8Efu7O2gDzv05FtjsYBTcGyaZbghrpVcBP+kXc+ERcZ6/j5jg8RnMFgXWJ0Q0Fjt8DP66l6DJExte4vletSaxy/9HSQnzJ0k8ZmrzcDSU2kvq8fCWP5YMG8fdMDLOeyfuZNwceWGjr2XCz25s4+kIdITKHtUqvBbRzRP75HYylbgBn4yr9Xgzm06IrKny7eHRiD/wYJxBpNMDXKpBMdyAyWOZj/wO+qbzdci2sr44C1ra8+DjV7zS+ml/+OSBZmeBejVOSIR34C0yU4EKMawkI9zgAASV15sSy7NPwABjAKAIAAAxaPzBbHEZ/sCAAAAAARZWg==', 'base64');

test('default installation streams and sorts every reference dictionary, supports partial replacements and restores defaults atomically', async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    let failure = '';
    const { gzipSync } = require('node:zlib');
    const wikt = [
      { word: 'zebra', lang_code: 'en', pos: 'noun', senses: [{ glosses: ['An animal.'] }] },
      { word: 'book', lang_code: 'en', pos: 'noun', senses: [{ glosses: ['A written work.'] }], sounds: [{ tags: ['UK'], mp3_url: 'https://upload.wikimedia.org/wikipedia/commons/b/book-uk.mp3' }] },
      { word: 'book', lang_code: 'en', pos: 'verb', senses: [{ glosses: ['To reserve.'] }], sounds: [{ tags: ['US'], mp3_url: 'https://upload.wikimedia.org/wikipedia/commons/b/book-us.mp3' }] },
      { word: 'ignored', lang_code: 'fr', pos: 'noun', senses: [{ glosses: ['Not English.'] }] }
    ].map(entry => JSON.stringify(entry)).join('\n');
    const simple = gzipSync(JSON.stringify({ word: 'book', pos: 'noun', senses: [{ glosses: ['A simple book.'], examples: [{ text: 'Read a book.' }] }] }) + '\n');
    await page.route('**/*', async route => {
      const url = route.request().url();
      if (failure && url.includes(failure)) return route.fulfill({ status: 503, body: 'unavailable' });
      if (url.startsWith('http://dictionary-install.test/')) {
        const file = new URL(url).pathname.slice(1);
        return route.fulfill({ contentType: file.endsWith('.js') ? 'application/javascript' : 'text/html',
          headers: { 'Content-Security-Policy': "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
          body: file ? await fs.readFile('extension/' + file) : '<!doctype html><meta charset="utf-8">' });
      }
      const headers = { 'Access-Control-Allow-Origin': '*' };
      if (url.includes('freedict-eng-rus')) return route.fulfill({ headers, body: archiveFixture });
      if (url.includes('cefrj-vocabulary')) return route.fulfill({ headers, body: 'headword,pos,CEFR\nbook/books,noun,A1\n' });
      if (url.includes('octanove-vocabulary')) return route.fulfill({ headers, body: 'headword,pos,CEFR\nzebra,noun,C1\n' });
      if (url.includes('en_50k.txt')) return route.fulfill({ headers, body: 'zebra 1000\nbook 900\n' });
      if (url.includes('simple-extract')) return route.fulfill({ headers, body: simple });
      if (url.includes('kaikki.org-dictionary-English')) return route.fulfill({ headers, body: wikt });
      throw new Error('Unexpected request: ' + url);
    });
    await page.addInitScript(() => { window.saved = {}; window.browser = { storage: { local: { set: async values => Object.assign(window.saved, values) } } }; });
    await page.goto('http://dictionary-install.test/');
    for (const script of ['freedict.js', 'enghelper.js', 'vendor/xz.js', 'dictionary-install.js', 'dictionary.js']) await page.addScriptTag({ url: 'http://dictionary-install.test/' + script });
    const initial = await page.evaluate(async () => {
      window.progress = [];
      return SubplayerDictionary.installDefaults(message => window.progress.push(message));
    });
    assert.equal(initial.mode, 'enghelper');
    assert.deepEqual(initial.files.map(file => file.name).sort(), ['cefr.tsv', 'eng-rus.dict', 'eng-rus.idx', 'eng-rus.ifo', 'frequency.tsv', 'simple.tsv', 'wiktionary.tsv']);
    assert.ok(initial.files.every(file => file.size > 0));
    const book = await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'));
    assert.equal(book.definition, 'A simple book.');
    assert.equal(book.translation, 'книга');
    assert.equal(book.level, 'A1');
    assert.equal(book.audioUrl, '');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('zebra'))).level, 'C1');
    assert.equal(await page.evaluate(() => SubplayerDictionary.lookup('ignored')), null);
    assert.ok((await page.evaluate(() => window.progress)).includes('Sorting dictionaries…'));
    assert.equal((await page.evaluate(() => window.progress)).some(item => item.includes('audio/index.tsv')), false);

    await page.evaluate(() => SubplayerDictionary.importFiles([new File(['book\thttps://upload.wikimedia.org/wikipedia/commons/a/a1/custom.mp3\n'], 'custom.tsv')], 'audio'));
    assert.match((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).audioUrl, /custom\.mp3$/);
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).files.length, 8);

    await page.evaluate(() => SubplayerDictionary.importFiles([new File(['book\tnoun\tA replaced definition.\tReplacement example.\n'], 'custom.tsv')], 'simple'));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'A replaced definition.');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).translation, 'книга');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('zebra'))).level, 'C1');
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).files.length, 8);
    const revision = await page.evaluate(() => window.saved.dictionaryRevision);
    await assert.rejects(() => page.evaluate(() => SubplayerDictionary.importFiles([new File(['broken'], 'mine.tsv')], 'simple')), /malformed/);
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revision);

    assert.equal(await page.evaluate(async () => {
      const controller = new AbortController();
      try {
        await SubplayerDictionary.installDefaults(message => {
          if (message.startsWith('Sorting')) setTimeout(() => controller.abort(), 0);
        }, controller.signal);
      } catch (error) { return error.name; }
    }), 'AbortError');
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revision);
    assert.equal(await page.evaluate(async () => {
      const controller = new AbortController(), original = SubplayerEngHelper.prepare;
      SubplayerEngHelper.prepare = async files => { const bundle = await original(files); controller.abort(); return bundle; };
      try { await SubplayerDictionary.installDefaults(undefined, controller.signal); }
      catch (error) { return error.name; }
      finally { SubplayerEngHelper.prepare = original; }
    }), 'AbortError');
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revision);

    failure = 'kaikki.org-dictionary-English';
    await assert.rejects(() => page.evaluate(() => SubplayerDictionary.installDefaults()), /503/);
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revision);
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'A replaced definition.');
    failure = '';
    assert.equal(await page.evaluate(async () => {
      const controller = new AbortController(); controller.abort();
      try { await SubplayerDictionary.installDefaults(undefined, controller.signal); } catch (error) { return error.name; }
    }), 'AbortError');
    assert.equal(await page.evaluate(() => window.saved.dictionaryRevision), revision);

    await page.evaluate(() => SubplayerDictionary.importFile(new File(['[{"word":"book","definition":"JSON override"}]'], 'custom.json')));
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book'))).definition, 'JSON override');
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('zebra'))).level, 'C1');
    await page.evaluate(() => SubplayerDictionary.installDefaults());
    assert.equal((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).definition, 'A simple book.');
    assert.match((await page.evaluate(() => SubplayerDictionary.lookup('book', 'a book'))).audioUrl, /custom\.mp3$/);
    assert.equal((await page.evaluate(() => SubplayerDictionary.status())).files.length, 8);
    await page.waitForFunction(async () => !(await indexedDB.databases()).some(db => db.name.startsWith('subplayer-dictionary-install-')));
  } finally { await browser.close(); }
});
