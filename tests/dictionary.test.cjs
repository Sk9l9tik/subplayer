const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = vm.createContext({ TextEncoder });
vm.runInContext(fs.readFileSync('extension/dictionary.js', 'utf8'), context);
const parse = (text, name = 'dictionary.json') => JSON.parse(JSON.stringify(context.SubplayerDictionary.parse(text, name)));

test('JSON dictionary normalizes words and preserves learning fields and forms', () => {
  const [entry] = parse(JSON.stringify([{ word: ' Hello ', definition: '<literal>', translation: 'привет', forms: ['HELLOS'], senses: [{ pos: 'noun', translations: ['привет'] }], components: [{ part: 'hello', meaning: 'greeting' }], audio: 'SUQzAA==' }]));
  assert.equal(entry.word, 'Hello');
  assert.equal(entry.key, 'hello');
  assert.deepEqual(entry.formKeys, ['hellos']);
  assert.equal(entry.definition, '<literal>');
  assert.equal(entry.senses[0].translations[0], 'привет');
  assert.equal(entry.components[0].meaning, 'greeting');
  assert.equal(entry.audio, 'SUQzAA==');
});

test('TSV dictionary accepts BOM/CRLF and named columns with pipe-separated lists', () => {
  const [entry] = parse('\uFEFFword\tdefinition\ttranslation\tforms\tsynonyms\r\nwalk\tmove on foot\tидти\twalked| walking\tgo|stroll\r\n', 'dict.tsv');
  assert.equal(entry.definition, 'move on foot');
  assert.deepEqual(entry.forms, ['walked', 'walking']);
  assert.deepEqual(entry.synonyms, ['go', 'stroll']);
});

test('dictionary parser rejects malformed and oversized entries before import', () => {
  for (const value of [[], {}, [null], [{ word: '' }], [{ word: 'a', forms: 'bad' }], [{ word: 'a', audio: '?!' }], [{ word: 'a', senses: [null] }], [{ word: 'a', definition: 'a'.repeat(8193) }], [{ word: 'a' }, { word: 'A' }]]) {
    assert.throws(() => parse(JSON.stringify(value)));
  }
  for (const text of ['definition\nhello', 'word\tword\na\tb', 'word\thidden\na\tb', 'word\tdefinition\na']) assert.throws(() => parse(text, 'bad.tsv'));
  assert.throws(() => parse('[{"word":"a"}]', 'bad.zip'), /json or .tsv/);
  assert.throws(() => parse(' '.repeat(32 * 1024 * 1024 + 1)), /32 MiB/);
});
