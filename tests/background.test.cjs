const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(lookup = async () => ({ definition: 'test' }), exportNote = async () => ({ exported: true })) {
  let listener, onChanged;
  const browser = {
    runtime: { id: 'subplayer@enghelper.local', onMessage: { addListener(fn) { listener = fn; } }, onConnect: { addListener() {} } },
    storage: { local: { get: async () => ({ enghelperSettings: {} }) }, onChanged: { addListener(fn) { onChanged = fn; } } },
    commands: { onCommand: { addListener() {} } }
  };
  const SubplayerDictionary = { lookup: async () => null, status: async () => ({ name: 'dict', count: 2 }) };
  const SubplayerLookup = { settings: value => value, lookup, retranslate: lookup, localResult: (_message, entry) => entry };
  const SubplayerAnki = { exportNote, status: async () => ({ available: true, version: 6 }) };
  vm.runInNewContext(fs.readFileSync('extension/background.js', 'utf8'), { browser, TextEncoder, SubplayerDictionary, SubplayerLookup, SubplayerAnki });
  const send = (message, sender = { id: browser.runtime.id }) => listener(message, sender);
  send.changed = changes => onChanged(changes, 'local');
  send.anki = SubplayerAnki;
  send.dictionary = SubplayerDictionary;
  return send;
}

test('background bounds JS concurrency, rejects foreign senders and reports errors', async () => {
  const resolvers = [];
  const send = setup(() => new Promise(resolve => resolvers.push(resolve)));
  const requests = Array.from({ length: 4 }, () => send({ action: 'lookup', word: 'hello' }));
  assert.equal((await send({ action: 'lookup', word: 'hello' })).ok, false);
  await new Promise(resolve => setImmediate(resolve));
  resolvers.forEach(resolve => resolve({ definition: 'hi' }));
  await Promise.all(requests);
  const failing = setup(() => Promise.reject(new Error('dictionary unavailable')));
  assert.match((await failing({ action: 'lookup', word: 'hello' })).error, /dictionary unavailable/);
  assert.equal(send({ action: 'shell' }), undefined);
  assert.equal(send({ action: 'lookup', word: 'hello' }, { id: 'other' }), undefined);
});

test('background forwards audio and screenshot exports to JS without native messaging', async () => {
  let forwarded;
  const send = setup(undefined, async message => { forwarded = message; return { exported: true }; });
  const request = { action: 'export', word: 'hello', videoAudio: 'A'.repeat(650 * 1024), picture: 'A'.repeat(700 * 1024) };
  assert.equal((await send(request)).ok, true);
  assert.deepEqual(forwarded, request);
});

test('background returns local lookup preview without waiting for remote lookup', async () => {
  let lookupCalls = 0;
  const send = setup(async () => { lookupCalls++; return new Promise(() => {}); });
  send.dictionary.lookup = async () => ({ definition: 'local definition', translation: 'локально' });
  const response = await send({ action: 'lookupPreview', word: 'hello', sentence: 'Say hello.' });
  assert.deepEqual(response.result, { definition: 'local definition', translation: 'локально' });
  assert.equal(lookupCalls, 0);
});

test('background passes sentence context to local lexical lookup for part-of-speech selection', async () => {
  const send = setup(async (_message, entry) => entry);
  let received;
  send.dictionary.lookup = async (...args) => { received = args; return { pos: 'verb' }; };
  const response = await send({ action: 'lookup', word: 'book', sentence: 'I book a table' });
  assert.deepEqual(received, ['book', 'I book a table']);
  assert.equal(response.result.pos, 'verb');
});

test('background bounds UTF-8 fields and total message size', async () => {
  let calls = 0;
  const send = setup(async () => { calls++; return {}; });
  assert.equal((await send({ action: 'lookup', word: 'é'.repeat(128) })).ok, true);
  assert.equal((await send({ action: 'lookup', word: 'é'.repeat(129) })).ok, false);
  assert.equal((await send({ action: 'lookup', word: '' })).ok, false);
  assert.equal((await send({ action: 'lookup', word: [] })).ok, false);
  assert.equal((await send({ action: 'export', word: 'a', tags: [1] })).ok, false);
  assert.equal((await send({ action: 'lookup', word: 'a', extra: 'A'.repeat(2 * 1024 * 1024) })).error, 'Request is too large.');
  assert.equal(calls, 1);
});

test('background caches contextual lookups and invalidates settings/import changes, never exports', async () => {
  let calls = 0;
  const count = async () => { calls++; return { definition: 'test' }; };
  const send = setup(count, count);
  const message = { action: 'lookup', word: 'hello', sentence: 'Say hello' };
  await send(message); await send(message);
  assert.equal(calls, 1);
  send.changed({ enghelperSettings: {} });
  await send(message);
  assert.equal(calls, 2);
  send.changed({ dictionaryRevision: {} });
  await send(message);
  assert.equal(calls, 3);
  await send({ ...message, sentence: 'Another hello' });
  assert.equal(calls, 4);
  await send({ action: 'export', word: 'hello' }); await send({ action: 'export', word: 'hello' });
  assert.equal(calls, 6);
});

test('background does not repopulate cache with results pending across dictionary changes', async () => {
  let calls = 0, finish;
  const send = setup(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const message = { action: 'lookup', word: 'hello' };
  const first = send(message);
  await new Promise(resolve => setImmediate(resolve));
  send.changed({ dictionaryRevision: {} });
  finish({ definition: 'old' }); await first;
  const second = send(message);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 2);
  finish({ definition: 'new' }); await second;
});

test('explicit retranslation bypasses normal lookup cache and validates bounded history', async () => {
  let calls = 0;
  const send = setup(async message => ({ sentenceTranslation: message.action + ++calls }));
  const request = { action: 'lookup', word: 'hello', sentence: 'Say hello.' };
  await send(request); await send(request);
  assert.equal(calls, 1);
  const retry = { ...request, action: 'retranslate', previousTranslations: ['Скажи привет.'] };
  assert.equal((await send(retry)).result.sentenceTranslation, 'retranslate2');
  assert.equal((await send(retry)).result.sentenceTranslation, 'retranslate3');
  assert.equal((await send({ ...retry, previousTranslations: Array(4).fill('old') })).ok, false);
  assert.equal((await send({ ...retry, previousTranslations: [123] })).ok, false);
  assert.equal((await send({ ...retry, previousTranslations: ['x'.repeat(32769)] })).ok, false);
});

test('status reports dictionary/translation separately from Anki without leaking settings', async () => {
  const send = setup();
  const result = (await send({ action: 'status' })).result;
  assert.equal(result.export, true);
  assert.equal(result.dictionary.count, 2);
  assert.equal(result.translationConfigured, true);
  assert.equal(result.ankiKey, undefined);
  send.anki.status = async () => { throw new Error('AnkiConnect unavailable'); };
  const unavailable = (await send({ action: 'status' })).result;
  assert.equal(unavailable.export, false);
  assert.match(unavailable.warning, /unavailable/);
});
