const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium, firefox } = require('playwright');
const { gzipSync } = require('node:zlib');

async function launch() {
  return process.env.SUBPLAYER_BROWSER === 'firefox'
    ? firefox.launch({ headless: true })
    : chromium.launch({ executablePath: process.env.SUBPLAYER_CHROMIUM, headless: true, args: ['--no-sandbox'] });
}

function indexRecord(key, offset, size) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(offset, 0);
  header.writeUInt32BE(size, 4);
  return Buffer.concat([Buffer.from(key), Buffer.from([0]), header]);
}

function article(definition, translation) {
  return `<div><font color="gray">bʊk</font><br><div><font class="grammar">noun</font></div>${definition}<ol><li><div>${translation}</div></li></ol></div>`;
}

function fixture() {
  const articles = [
    ['book', article('a written work', 'книга')],
    ['book', article('to reserve in advance', 'заказывать')],
    ['fall', article('to move downward', 'падать')],
    ['fall for', article('to be attracted to', 'влюбиться')],
    ['look after', article('to take care of', 'заботиться')]
  ];
  let offset = 0;
  const dict = [];
  const records = [];
  for (const [key, html] of articles) {
    const bytes = Buffer.from(html);
    records.push(indexRecord(key, offset, bytes.length));
    dict.push(bytes);
    offset += bytes.length;
  }
  const index = Buffer.concat(records);
  const info = Buffer.from(`StarDict's dict ifo file\nversion=2.4.2\nbookname=Fixture\nwordcount=${articles.length}\nidxfilesize=${index.length}\nsametypesequence=h\n`);
  return { info, index, dict: Buffer.concat(dict) };
}

async function withPage(run) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    await page.addScriptTag({ path: 'extension/freedict.js' });
    await run(page);
  } finally {
    await browser.close();
  }
}

function filesFor(data, compressed = false) {
  const index = compressed ? gzipSync(data.index) : data.index;
  return Object.fromEntries(Object.entries({ info: data.info, index, dict: data.dict }).map(([key, bytes]) => [key, bytes.toString('base64')]));
}

test('reads StarDict plain and gzip indices, merges duplicate headwords, and performs morphology/contraction/phrasal lookup', async () => {
  const data = fixture();
  await withPage(async page => {
    for (const compressed of [false, true]) {
      const encoded = filesFor(data, compressed);
      const result = await page.evaluate(async ({ encoded, compressed }) => {
        const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
        const files = [
          new File([decode(encoded.info)], 'eng-rus.ifo'),
          new File([decode(encoded.index)], compressed ? 'eng-rus.idx.gz' : 'eng-rus.idx'),
          new File([decode(encoded.dict)], 'eng-rus.dict')
        ];
        const bundle = await SubplayerFreeDict.prepare(files);
        const book = await SubplayerFreeDict.lookup(bundle, 'BOOKS!');
        const contraction = await SubplayerFreeDict.lookup(bundle, "book's");
        const irregular = await SubplayerFreeDict.lookup(bundle, 'fell');
        const phrasal = await SubplayerFreeDict.lookupPhrasal(bundle, 'fell', ['for', 'her']);
        const twoWords = await SubplayerFreeDict.lookupPhrasal(bundle, 'look', ['after', 'him']);
        return {
          format: bundle.format,
          meta: bundle.meta,
          entryCount: bundle.entries.length,
          book,
          contraction,
          irregular,
          phrasal,
          twoWords
        };
      }, { encoded, compressed });
      assert.equal(result.format, 'stardict-h');
      assert.equal(result.meta.bookname, 'Fixture');
      assert.equal(result.entryCount, 5);
      assert.equal(result.book.headword, 'book');
      assert.deepEqual(result.book.senses.map(sense => sense.definition), ['a written work', 'to reserve in advance']);
      assert.deepEqual(result.book.senses.map(sense => sense.translations), [['книга'], ['заказывать']]);
      assert.equal(result.book.ipa, '/bʊk/');
      assert.equal(result.contraction.headword, 'book');
      assert.equal(result.irregular.headword, 'fall');
      assert.equal(result.phrasal.entry.headword, 'fall for');
      assert.equal(result.phrasal.consumed, 1);
      assert.equal(result.twoWords.entry.headword, 'look after');
      assert.equal(result.twoWords.consumed, 1);
    }
  });
});

test('rejects invalid metadata, index records, and dictionary offsets', async () => {
  const data = fixture();
  await withPage(async page => {
    const results = await page.evaluate(async ({ info, index, dict, dictionarySize }) => {
      const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
      info = decode(info);
      index = decode(index);
      dict = decode(dict);
      const make = (ifo, idx, dictionary = dict) => [
        new File([ifo], 'bad.ifo'), new File([idx], 'bad.idx'), new File([dictionary], 'bad.dict')
      ];
      const rejects = async files => {
        try { await SubplayerFreeDict.prepare(files); return false; }
        catch { return true; }
      };
      const malformed = new Uint8Array([97, 0, 0, 0]);
      const badOffset = new Uint8Array(index);
      new DataView(badOffset.buffer).setUint32(5, dictionarySize + 1, false);
      const validInfo = new TextDecoder().decode(info);
      return {
        unsupported: await rejects(make(validInfo.replace('sametypesequence=h', 'sametypesequence=m'), index)),
        malformed: await rejects(make(validInfo, malformed)),
        offset: await rejects(make(validInfo, badOffset))
      };
    }, { info: data.info.toString('base64'), index: data.index.toString('base64'), dict: data.dict.toString('base64'), dictionarySize: data.dict.length });
    assert.deepEqual(results, { unsupported: true, malformed: true, offset: true });
  });
});
