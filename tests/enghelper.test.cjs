const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Blob } = require('node:buffer');

function loadEngine(freedict) {
  const context = { TextEncoder, TextDecoder, console, ...(freedict ? { SubplayerFreeDict: freedict } : {}) };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync('extension/enghelper.js', 'utf8'), context);
  return context.SubplayerEngHelper;
}

function trackedFile(name, text) {
  const blob = new Blob([text]);
  const requests = [];
  return {
    name, size: blob.size, requests,
    slice(start, end) {
      requests.push([start, end]);
      return blob.slice(start, end);
    }
  };
}

function fixture() {
  const files = [
    trackedFile('wiktionary.tsv', [
      'alpha\tnoun\t\t\t\t\t\t\t',
      'alpha\tverb\t\t\t\t\t\t\talpha is a test component.',
      'book\tnoun\t\t\t\tbooks\tvolume\x1fwork\t\tA written work.',
      'book\tverb\t\t\t\tbooks\x1fbooking\t\talpha\treserve in advance.',
      'booked\tverb\tbook\tsimple past and past participle of book\t\t\t\t\t',
      'calm\tadjective\t\t\tformal\tcalmer\x1fcalmest\tpeaceful\x1fquiet\t\tfree from agitation.',
      'look up\tnoun\t\t\t\t\t\t\tA view upward.',
      'look up\tverb\t\t\t\t\t\t\tsearch for information.',
      'run\tverb\t\t\t\t-ran\x1frunning\t\t\tnot in Wiktionary.',
      'zebra\tnoun\t\t\t\t\t\t\tAn animal.'
    ].join('\n')),
    trackedFile('simple.tsv', [
      'book\tnoun\tprinted work\x1fsecond definition\tI read a book.',
      'book\tverb\tto reserve,\tI book a table.',
      'calm\tadjective\tpeaceful and quiet\tShe stayed calm.',
      'look up\tverb\tsearch for\tLook it up.',
      'run\tverb\tmove quickly\tThey run.'
    ].join('\n') + '\n'),
    trackedFile('cefr.tsv', 'book\tnoun\tA1\ncalm\tadjective\tB1\n'),
    trackedFile('frequency.tsv', 'book\t1\ncalm\t9000\nrun\t12000\n')
  ];
  return files;
}

test('prepare retains recognized blobs and supports independent dictionary types', async () => {
  const engine = loadEngine();
  const files = fixture();
  const bundle = await engine.prepare([...files, trackedFile('ignored.json', 'large'), trackedFile('README', 'a'), trackedFile('README', 'b')]);
  assert.equal(bundle.format, 'enghelper');
  assert.ok(bundle.count > 0);
  assert.equal(bundle.files.wiktionary, files[0]);
  assert.deepEqual(Array.from(bundle.warnings), []);
  assert.equal((await engine.prepare([files[1]])).files.simple, files[1]);
  await assert.rejects(() => engine.prepare([trackedFile('simple.tsv', 'x')]), /simple.tsv is empty or malformed/);
  await assert.rejects(() => engine.prepare([trackedFile('unknown.tsv', 'x')]), /No supported dictionary/);
  await assert.rejects(() => engine.prepare([files[0], trackedFile('wiktionary.tsv', 'duplicate')]), /Duplicate dictionary file/);
});

test('binary search reads bounded slices and resolves POS, forms, simple definitions, levels, and metadata', async () => {
  const files = fixture();
  const engine = loadEngine();
  const bundle = await engine.prepare(files);
  const book = await engine.lookup(bundle, 'book', 'I book a table');
  assert.equal(book.pos, 'verb');
  assert.equal(book.definition, 'to reserve.');
  assert.equal(book.example, 'I book a table.');
  assert.deepEqual(Array.from(book.components, component => ({ ...component })), [{ part: 'alpha', meaning: 'alpha is a test component' }]);
  assert.equal(book.level, 'A1');

  const form = await engine.lookup(bundle, 'booked', 'They have booked a room');
  assert.equal(form.lemma, 'book');
  assert.equal(form.inflection, 'past participle');
  assert.equal(form.pos, 'verb');
  assert.deepEqual(Array.from(form.forms), ['books', 'booking']);

  const calm = await engine.lookup(bundle, 'calm', 'a calm day');
  assert.equal(calm.pos, 'adjective');
  assert.deepEqual(Array.from(calm.labels), ['formal']);
  assert.deepEqual(Array.from(calm.synonyms), ['peaceful', 'quiet']);
  assert.equal(calm.level, 'B1');

  const phrase = await engine.lookup(bundle, 'look up', 'to look up a word');
  assert.equal(phrase.pos, 'verb');
  assert.equal(phrase.definition, 'search for');

  const unknownLevel = await engine.lookup(bundle, 'run', 'they run');
  assert.equal(unknownLevel.level, 'C2');
  assert.equal(unknownLevel.levelEstimated, true);
  assert.ok(files[0].requests.length > 0);
  assert.ok(files.every(file => file.requests.every(([start, end]) => end - start <= 4096)));
});

test('Simple English and CEFR override formal glosses and frequency estimates for each matching part of speech', async () => {
  const engine = loadEngine();
  const wiktionary = trackedFile('wiktionary.tsv', [
    'first\tadjective\t\t\t\t\t\t\tPreceding all others of a series or kind; the ordinal of one; earliest.',
    'first\tadverb\t\t\t\t\t\t\tBefore anything else; firstly.',
    'first\tnoun\t\t\t\t\t\t\tThe person or thing in the first position.'
  ].join('\n') + '\n');
  const simple = trackedFile('simple.tsv', [
    "first\tadjective\tHappening or coming before all other similar things or people.\tI don't like the job much at first.",
    'first\tadverb\tBefore anyone/anything else.\tShe regarded herself, first and last, as a musician.',
    'first\tnoun\tA first is something that has not happened before.\tWell, that is a first.'
  ].join('\n') + '\n');
  const cefr = trackedFile('cefr.tsv', 'first\tadjective\tA1\nfirst\tadverb\tA1\n');
  const frequency = trackedFile('frequency.tsv', 'first\t12001\n');
  const bundle = await engine.prepare([wiktionary, simple, cefr, frequency]);
  const nounBundle = await engine.prepare([
    trackedFile('wiktionary.tsv', 'first\tnoun\t\t\t\t\t\t\tThe person or thing in the first position.\n'), simple, cefr, frequency
  ]);
  for (const [source, pos, definition] of [
    [bundle, 'adjective', 'Happening or coming before all other similar things or people.'],
    [nounBundle, 'noun', 'A first is something that has not happened before.']
  ]) {
    const result = await engine.lookup(source, 'first', 'The first thing.');
    assert.equal(result.pos, pos);
    assert.equal(result.definition, definition);
    assert.ok(result.example);
    assert.equal(result.level, 'A1');
    assert.equal(result.levelEstimated, false);
  }
  const missingSources = await engine.prepare([wiktionary, frequency]);
  const fallback = await engine.lookup(missingSources, 'first', 'The first thing.');
  assert.equal(fallback.definition, '');
  assert.equal(fallback.level, 'C2');
  assert.equal(fallback.levelEstimated, true);
  assert.match(missingSources.warnings[0], /simple.tsv, cefr.tsv/);
});

test('FreeDict metadata and senses are incorporated without changing lexical data', async () => {
  let received;
  const free = { prepare: async files => ({ format: 'stardict-h', count: files.length }), lookup: async (_bundle, word) => {
    received = word;
    return { headword: 'zebra', ipa: '/ˈziːbrə/', senses: [{ pos: 'noun', definition: 'striped animal', translations: ['зебра'] }] };
  } };
  const engine = loadEngine(free);
  const files = fixture();
  files.push(trackedFile('eng-rus.ifo', 'ifo'), trackedFile('eng-rus.idx', 'idx'), trackedFile('eng-rus.dict', 'dict'));
  const bundle = await engine.prepare(files);
  const result = await engine.lookup(bundle, 'zebra', 'a zebra');
  assert.equal(received, 'zebra');
  assert.equal(result.ipa, '/ˈziːbrə/');
  assert.equal(result.translation, 'зебра');
  assert.equal(result.senses[0].definition, 'striped animal');
});

function loadInstaller() {
  const context = { TextEncoder, TextDecoder, Blob, ReadableStream, console };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync('extension/dictionary-install.js', 'utf8'), context);
  return context.SubplayerDictionaryInstaller;
}

test('installer conversion matches reference forms, labels, synonyms, components and definitions', () => {
  const engine = loadInstaller();
  const entry = {
    word: 'Notarized', pos: 'verb',
    senses: [
      { tags: ['form-of'], form_of: [{ word: 'notarize' }], glosses: ['simple past and past participle of notarize'] },
      { tags: ['form-of', 'dialectal'], form_of: [{ word: 'wrong' }], glosses: ['of wrong'] },
      { tags: ['formal'], glosses: ['A  certified\tthing.'], synonyms: [{ word: 'certified' }, { word: 'rare', tags: ['rare'] }] },
      { glosses: ['Other\x1fmeaning'] }
    ],
    forms: [{ form: 'Notarized' }, { form: 'notarizing' }, { form: 'notarizing' }, { form: 'x', tags: ['archaic'] }],
    synonyms: [{ word: 'approved' }, { word: 'wrong', sense: 'another' }, { word: 'thesaurus', source: 'Thesaurus' }],
    etymology_templates: [{ name: 'suffix', args: { 1: 'en', 2: 'notary', 3: 'ize' } }]
  };
  assert.deepEqual(Array.from(engine.wiktionaryLines(entry)), [
    'notarized\tverb\tnotarize\tsimple past and past participle\t\t\t\t\t',
    'notarized\tverb\t\t\tformal\tnotarizing\tapproved\x1fcertified\tnotary\x1f-ize\tA certified thing.\x1fOther meaning'
  ]);
  assert.equal(engine.simpleLine({ word: 'Book', pos: 'noun', senses: [{ glosses: ['A book.'], examples: [{ text: 'Read  a book.' }] }] }), 'book\tnoun\tA book.\tRead a book.');
  assert.equal(engine.simpleLine({ word: 'Books', pos: 'noun', senses: [{ tags: ['form-of'], glosses: ['plural of book'] }] }), '');
  assert.equal(engine.wiktionaryLines({ word: 'Name', pos: 'name' }).length, 0);
});

test('installer parses quoted CEFR CSV and incrementally decodes JSONL across UTF-8 boundaries', async () => {
  const engine = loadInstaller();
  assert.deepEqual(Array.from(engine.csvRows('headword,pos,CEFR\r\n"a,b",noun,A1\r\n"say ""yes""",verb,B1\n'), row => Array.from(row)), [
    ['headword', 'pos', 'CEFR'], ['a,b', 'noun', 'A1'], ['say "yes"', 'verb', 'B1']
  ]);
  const bytes = new TextEncoder().encode('{"word":"ёж"}\n{"word":"end"}');
  const stream = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const values = [];
  let read = 0;
  for await (const value of engine.jsonLines(stream, size => { read += size; })) values.push(value.word);
  assert.deepEqual(values, ['ёж', 'end']);
  assert.equal(read, bytes.length);
  const malformed = new Blob(['{"word":']).stream();
  await assert.rejects(async () => { for await (const value of engine.jsonLines(malformed)) assert.fail(value); }, /JSON/);
});

test('multiword inflections resolve the verb even when an adjective appears first', async () => {
  const engine = loadEngine();
  const bundle = await engine.prepare([trackedFile('wiktionary.tsv', [
    'turn out\tverb\t\t\t\t\t\t\tTo end up.',
    'turned out\tadjective\t\t\t\t\t\t\tDressed.',
    'turned out\tverb\tturn out\tsimple past\t\t\t\t\t'
  ].join('\n'))]);
  const entry = await engine.lookup(bundle, 'turned out', 'It turned out pretty fun.');
  assert.equal(entry.phrasalLemma, 'turn out');
  assert.equal(entry.pos, 'verb');
  assert.equal(entry.glosses[0], 'To end up.');
});
