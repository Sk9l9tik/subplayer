const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(lookup = async () => ({ definition: 'test' }), exportNote = async () => ({ exported: true }), settings = {}) {
  let listener, onChanged;
  const browser = {
    runtime: { id: require('../extension/manifest.json').browser_specific_settings.gecko.id,
      getURL: path => 'moz-extension://test/' + path,
      onInstalled: { addListener(fn) { browser.installed = fn; } },
      onMessage: { addListener(fn) { listener = fn; } }, onConnect: { addListener() {} } },
    storage: { local: { get: async () => ({ enghelperSettings: settings }) }, onChanged: { addListener(fn) { onChanged = fn; } } },
    commands: { onCommand: { addListener(fn) { browser.command = fn; } } },
    browserAction: { openPopup: async () => { browser.popupOpened = true; } }
  };
  const SubplayerDictionary = { lookup: async () => null, status: async () => ({ name: 'dict', count: 2 }) };
  const SubplayerLookup = { settings: value => ({ ...value, openRouterModels: (value.openRouterModel || '').split(';').filter(Boolean) }), lookup, retranslate: lookup, retranslateStream: lookup, localResult: (_message, entry) => entry };
  const SubplayerAnki = { exportNote, status: async () => ({ available: true, version: 6 }) };
  vm.runInNewContext(fs.readFileSync('extension/background.js', 'utf8'), { browser, TextEncoder, SubplayerDictionary, SubplayerLookup, SubplayerAnki });
  const send = (message, sender = { id: browser.runtime.id }) => listener(message, sender);
  send.changed = changes => onChanged(changes, 'local');
  send.anki = SubplayerAnki;
  send.dictionary = SubplayerDictionary;
  send.translation = SubplayerLookup;
  send.browser = browser;
  return send;
}

test('Guide opens on installation but not on extension or browser updates', async () => {
  const { browser } = setup();
  const opened = [];
  browser.tabs = { create: async ({ url }) => opened.push(url) };
  for (const reason of ['install', 'update', 'browser_update']) await browser.installed({ reason });
  assert.deepEqual(opened, ['moz-extension://test/guide.html']);
});

test('menu avoids Alt+M and position reset targets the active tab', async () => {
  const { commands } = require('../extension/manifest.json');
  assert.equal(commands._execute_browser_action.suggested_key.default, 'Ctrl+Shift+8');
  assert.equal(commands['reset-position'].suggested_key.default, 'Ctrl+Shift+9');
  const { browser } = setup();
  const sent = [];
  browser.tabs = { query: async () => [{ id: 7 }], sendMessage: async (id, message) => sent.push([id, message.action]) };
  await browser.command('reset-position');
  assert.deepEqual(sent, [[7, 'resetPosition']]);
});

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

test('prefetch warms only local contextual entries and refreshes on dictionary changes', async () => {
  const send = setup(() => assert.fail('speculative remote lookup'));
  const calls = [];
  send.dictionary.lookup = async word => { calls.push(word); return { word }; };
  const sentence = 'Hello world';
  const warm = { action: 'prefetch', words: ['Hello', 'world'], sentence };
  assert.equal((await send(warm)).ok, true);
  await send({ action: 'lookupPreview', word: 'Hello', sentence });
  assert.deepEqual(calls, ['Hello', 'world']);
  send.changed({ dictionaryRevision: {} });
  await send({ action: 'lookupPreview', word: 'Hello', sentence });
  assert.deepEqual(calls, ['Hello', 'world', 'Hello']);
  assert.equal((await send({ ...warm, words: Array(17).fill('over') })).ok, false);
});

test('editLast opens the saved note without a lookup or a second export', async () => {
  const send = setup(() => assert.fail(), () => assert.fail());
  send.anki.editLast = async () => ({ noteId: 99, opened: true });
  const response = await send({ action: 'editLast' });
  assert.equal(response.result.noteId, 99);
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
  assert.equal(result.translationConfigured, false);
  assert.equal(result.translationAvailable, null);
  assert.equal(result.ankiKey, undefined);
  send.anki.status = async () => { throw new Error('AnkiConnect unavailable'); };
  const unavailable = (await send({ action: 'status' })).result;
  assert.equal(unavailable.export, false);
  assert.match(unavailable.warning, /unavailable/);
});


test('service check streams a fixed sample with current API fields and preserves other service status', async () => {
  const saved = { openRouterKey: 'saved-key', openRouterModel: 'saved-model', ankiKey: 'anki-secret' };
  const send = setup(undefined, undefined, saved);
  const requests = [];
  const context = vm.createContext({ AbortController, TextDecoder, setTimeout, clearTimeout, fetch: async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    const source = 'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' }) } }] }) + '\n\ndata: [DONE]\n\n';
    return new Response(source, { headers: { 'Content-Type': 'text/event-stream' } });
  } });
  vm.runInContext(fs.readFileSync('extension/lookup.js', 'utf8'), context);
  Object.assign(send.translation, context.SubplayerLookup);
  const status = (await send({ action: 'status' })).result;
  assert.equal(status.translationConfigured, true);
  assert.equal(status.translationAvailable, null);
  assert.equal(requests.length, 0, 'ordinary status never sends an API request');
  const translationSettings = { translationUrl: 'https://tokenharbor.ai/v1', openRouterKey: 'thk_current', openRouterModel: 'qwen3.7-max' };
  const response = await send({ action: 'status', checkTranslation: true, translationSettings });
  assert.equal(response.ok, true);
  assert.equal(response.result.translationAvailable, true);
  assert.equal(response.result.export, true);
  assert.equal(response.result.dictionary.count, 2);
  assert.equal(response.result.warning, '');
  assert.equal(requests.length, 1);
  const { url, options, body } = requests[0];
  assert.equal(url, 'https://tokenharbor.ai/v1/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer thk_current');
  assert.equal(body.model, 'qwen3.7-max');
  assert.equal(body.stream, true);
  assert.equal(body.reasoning.enabled, false);
  assert.equal('max_tokens' in body, false);
  assert.equal(JSON.parse(body.messages[1].content).sentence, 'Say hello.');
  assert.equal(saved.openRouterKey, 'saved-key', 'checking unsaved fields does not save them');
  assert.equal(JSON.stringify(response).includes('thk_current'), false);
});

test('service checks skip unconfigured APIs and retain independent Anki and streaming failures', async () => {
  let calls = 0;
  const send = setup();
  send.translation.retranslateStream = async () => { calls++; throw new Error('quota exceeded'); };
  for (const translationSettings of [{}, { openRouterKey: 'key' }, { openRouterModel: 'model' }]) {
    const { result } = await send({ action: 'status', checkTranslation: true, translationSettings });
    assert.equal(result.translationConfigured, false);
    assert.equal(result.translationAvailable, null);
  }
  assert.equal(calls, 0);
  send.anki.status = async () => { throw new Error('Anki unavailable'); };
  const { result } = await send({ action: 'status', checkTranslation: true, translationSettings: { openRouterKey: 'key', openRouterModel: 'model' } });
  assert.equal(calls, 1);
  assert.equal(result.export, false);
  assert.equal(result.translationConfigured, true);
  assert.equal(result.translationAvailable, false);
  assert.equal(result.dictionary.count, 2);
  assert.match(result.warning, /Anki unavailable; Translation API: quota exceeded/);
  assert.equal((await send({ action: 'status', checkTranslation: 'yes' })).ok, false);
  assert.equal((await send({ action: 'status', translationSettings: [] })).ok, false);
});

test('shortcut sends one explicit state across frames and recovers after a failed request', async () => {
  const { browser } = setup();
  let fail = true;
  const frames = [true, false];
  browser.tabs = { query: async () => [{ id: 7 }], sendMessage: async (_, message) => {
    if (fail) throw new Error('Tab reloading');
    if (message.action === 'toggle') frames.fill(message.enabled);
    return { ok: true, enabled: frames[0] };
  } };
  await browser.command('toggle-subtitles');
  fail = false;
  await Promise.all([browser.command('toggle-subtitles'), browser.command('toggle-subtitles')]);
  assert.deepEqual(frames, [false, false]);
  await browser.command('toggle-subtitles');
  assert.deepEqual(frames, [true, true]);
});
