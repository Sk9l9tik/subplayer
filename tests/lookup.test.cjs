const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function setup(fetch) {
  const context = vm.createContext({ fetch, AbortController, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync('extension/lookup.js', 'utf8'), context);
  return context.SubplayerLookup;
}
const config = { openRouterKey: 'secret', openRouterModel: 'provider/model' };
const message = { word: 'hello', sentence: 'Say hello.' };
const reply = answer => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }) });

test('local dictionary works without network or API key', async () => {
  const api = setup(() => assert.fail('Must not contact OpenRouter'));
  const result = await api.lookup(message, { definition: 'greeting', translation: 'привет', forms: ['hellos'] }, api.settings());
  assert.equal(result.definition, 'greeting');
  assert.equal(result.translation, 'привет');
  assert.match(result.warning, /API key and model/);
  assert.equal(result.forms[0], 'hellos');
  const senses = await api.lookup(message, { senses: [{ definition: 'sense definition', translations: ['sense translation'] }] }, api.settings());
  assert.equal(senses.definition, 'sense definition');
  assert.equal(senses.translation, 'sense translation');
});

test('configured OpenRouter request sends selected context, keeps local definition, returns plain text', async () => {
  let request;
  const api = setup(async (url, options) => {
    request = { url, ...options };
    return reply({ definition: 'remote definition', translation: 'привет', sentenceTranslation: 'Скажи привет.' });
  });
  const result = await api.lookup(message, { definition: 'local definition' }, config);
  assert.equal(request.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer secret');
  assert.equal(request.redirect, 'error');
  assert.equal(request.credentials, 'omit');
  const body = JSON.parse(request.body);
  assert.equal(body.model, config.openRouterModel);
  assert.deepEqual(JSON.parse(body.messages[1].content), message);
  assert.equal(result.definition, 'local definition');
  assert.equal(result.translation, 'привет');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
  assert.equal(result.warning, '');
});

test('remote failures and malformed fields retain local results with warnings', async () => {
  for (const fetch of [async () => ({ ok: false, status: 401 }), async () => ({ ok: true, text: async () => 'not JSON' }), async () => reply({ definition: 'hello', translation: [], sentenceTranslation: 'bad' }), async () => reply({ definition: 'hello', translation: '', sentenceTranslation: '' }), async () => { throw new Error('Network unavailable'); }]) {
    const result = await setup(fetch).lookup(message, { definition: 'local', translation: 'local ru' }, config);
    assert.equal(result.definition, 'local');
    assert.equal(result.translation, 'local ru');
    assert.match(result.warning, /Translation unavailable/);
    assert.ok(!result.warning.includes('secret'));
  }
});

test('missing word can be explained by model; invalid settings are refused', async () => {
  const api = setup(async () => reply({ definition: 'a greeting', translation: 'привет', sentenceTranslation: 'Скажи привет.' }));
  const result = await api.lookup(message, null, config);
  assert.equal(result.definition, 'a greeting');
  assert.match(result.warning, /not found/);
  assert.throws(() => api.settings({ openRouterKey: {} }), /Invalid setting/);
  assert.throws(() => api.settings({ openRouterModel: 'x'.repeat(257) }), /Invalid setting/);
});
