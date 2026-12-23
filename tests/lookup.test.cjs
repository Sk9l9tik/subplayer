const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');

function setup(fetch) {
  const context = vm.createContext({ fetch, AbortController, setTimeout, clearTimeout, URLSearchParams, crypto: crypto.webcrypto, TextDecoder, TextEncoder });
  vm.runInContext(fs.readFileSync('extension/lookup.js', 'utf8'), context);
  return context.SubplayerLookup;
}
const config = { openRouterKey: 'secret', openRouterModel: 'provider/first; provider/second' };
const message = { word: 'hello', sentence: 'Say hello.' };
const yandexReply = (text = 'Скажи <b>привет</b>.') => ({ ok: true, text: async () => JSON.stringify({ code: 200, text: [text] }) });
const routerReply = answer => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }) });

function configured(api, value = config) { return api.settings(value); }

test('local preview exposes dictionary fields without issuing translation requests', () => {
  const api = setup(() => assert.fail('Preview must not call providers'));
  const result = api.localResult(message, { glosses: ['local gloss'], senses: [{ translations: ['местный'], definition: 'sense' }], components: [{ part: 'ste', meaning: 'succeed' }] });
  assert.equal(result.definition, 'local gloss');
  assert.equal(result.translation, 'местный');
  assert.equal(result.components[0].part, 'ste');
  assert.equal(result.sentenceTranslation, '');
});

test('pronunciation URL is retained only for Wikimedia HTTPS MP3 recordings', async () => {
  const api = setup(() => assert.fail('Pronunciation preview must not fetch audio'));
  const valid = 'https://upload.wikimedia.org/wikipedia/commons/a/a1/En-us-hello.mp3';
  assert.equal(api.localResult(message, { audioUrl: valid }).audioUrl, valid);
  assert.equal((await api.lookup({ word: 'hello' }, { audioUrl: valid })).audioUrl, valid);
  for (const audioUrl of [undefined, {}, 'javascript:alert(1)', 'http://upload.wikimedia.org/wikipedia/commons/a.mp3',
    'https://upload.wikimedia.org.evil.test/wikipedia/commons/a.mp3', 'https://evil.test/a.mp3',
    'https://upload.wikimedia.org/wikipedia/commons/a.svg', valid + '?redirect=evil', valid + '#fragment',
    'https://upload.wikimedia.org/wikipedia/commons/' + 'a'.repeat(8192) + '.mp3']) {
    assert.equal(api.localResult(message, { audioUrl }).audioUrl, '');
  }
});

test('local dictionary fields remain authoritative while Yandex translates the sentence and marked word', async () => {
  const calls = [];
  const api = setup(async (url, options) => {
    calls.push({ url: String(url), options });
    return yandexReply();
  });
  const result = await api.lookup(message, { definition: 'local definition', translation: 'локально', forms: ['hellos'] }, configured(api));
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/translate\.yandex\.net\/api\/v1\/tr\.json\/translate\?/);
  assert.equal(new URL(calls[0].url).searchParams.get('text'), 'Say <b>hello</b>.');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(result.definition, 'local definition');
  assert.equal(result.translation, 'локально');
  assert.equal(result.alignedSentence, 'привет');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
  assert.equal(result.forms[0], 'hellos');
  assert.equal(result.warning, '');
});

test('Yandex HTML breaks and spacing preserve words without visible entities or indentation', async () => {
  const api = setup(async () => yandexReply('  ДИН: Медленнее.<br />  Ты&nbsp; доведёшь меня до <b>  стенокардии </b>.  '));
  const result = await api.lookup({ word: 'angina', sentence: "DEAN: Slow down.\nYou are giving me angina." },
    { translation: 'стенокардия' }, configured(api));
  assert.equal(result.sentenceTranslation, 'ДИН: Медленнее.\nТы доведёшь меня до стенокардии.');
  assert.equal(result.alignedSentence, 'стенокардии');
});

test('standalone dictionary form stays separate from the inflected context highlight', async () => {
  const calls = [];
  const api = setup(async url => {
    const text = new URL(url).searchParams.get('text');
    calls.push(text);
    return yandexReply(text === '<b>acquaintance</b>' ? 'знакомство' : 'Он приказывает своему <b>знакомому</b>.');
  });
  const result = await api.lookup({ word: 'acquaintance', sentence: 'He orders his acquaintance.' },
    { definition: 'A person one knows.' }, configured(api));
  assert.equal(result.translation, 'знакомство');
  assert.equal(result.translationSource, 'Yandex');
  assert.equal(result.alignedSentence, 'знакомому');
  assert.equal(result.sentenceTranslation, 'Он приказывает своему знакомому.');
  assert.equal(calls.length, 2);
});

test('dictionary translations stay stable while Yandex alignment changes with subtitle context', async () => {
  const calls = [];
  const replies = ['Мы <b>сделаем</b> это.', 'Я не знаю, <b>что</b> делать.'];
  const api = setup(async url => {
    calls.push(String(url));
    return yandexReply(replies.shift());
  });
  const entry = { definition: 'An object or idea.', translation: 'вещь' };
  const first = await api.lookup({ word: 'thing', sentence: 'The first thing we do is install it.' }, entry, configured(api));
  const second = await api.lookup({ word: 'thing', sentence: 'I do not know what thing to choose.' }, entry, configured(api));
  assert.deepEqual([first.translation, second.translation], ['вещь', 'вещь']);
  assert.deepEqual([first.alignedSentence, second.alignedSentence], ['сделаем', 'что']);
  assert.deepEqual([first.sentenceTranslation, second.sentenceTranslation], ['Мы сделаем это.', 'Я не знаю, что делать.']);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => /^https:\/\/translate\.yandex\.net\//.test(url)));
});

test('explicit OpenRouter retry rotates semicolon models after failure and preserves local fields', async () => {
  const requests = [];
  const api = setup(async (url, options) => {
    if (String(url).startsWith('https://translate.yandex.net/')) return { ok: false, status: 503, text: async () => '' };
    const body = JSON.parse(options.body);
    requests.push({ authorization: options.headers.Authorization, model: body.model, body });
    if (body.model.endsWith('/first')) return { ok: false, status: 429, text: async () => '' };
    return routerReply({ definition: 'remote definition', translation: 'удалённый перевод', sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' });
  });
  const result = await api.retranslate(message, { definition: 'local definition', translation: 'местный перевод' }, configured(api));
  assert.deepEqual(requests.map(request => request.model), ['provider/first', 'provider/second']);
  assert.ok(requests.every(request => request.authorization === 'Bearer secret'));
  const body = requests[1].body;
  assert.deepEqual(JSON.parse(body.messages[1].content).requested, ['sentenceTranslation', 'alignedSentence']);
  assert.equal(result.definition, 'local definition');
  assert.equal(result.translation, 'местный перевод');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
  assert.equal(result.warning, '');
});

test('OpenRouter disables reasoning and matches EngHelper temperatures for plain and streaming retries', async () => {
  for (const streaming of [false, true]) {
    const requests = [];
    const api = setup(async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push({ url: String(url), body });
      const answer = { sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' };
      return streaming ? sseBody([
        'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(answer) } }] }) + '\n\n',
        'data: [DONE]\n\n'
      ]) : routerReply(answer);
    });
    for (const previousTranslations of [[], ['Другой перевод.']]) {
      await api[streaming ? 'retranslateStream' : 'retranslate']({ ...message, previousTranslations }, null, configured(api), () => {});
      const { url, body } = requests.at(-1);
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(body.reasoning.enabled, false);
      assert.equal(body.temperature, previousTranslations.length ? 0.3 : 0);
      assert.equal(body.model, 'provider/first');
      assert.equal(body.stream, streaming ? true : undefined);
    }
    assert.equal(requests.length, 2, 'disabling reasoning must not introduce additional provider requests');
  }
});

test('OpenRouter rejects invalid replies and tries subsequent model', async () => {
  const models = [];
  const api = setup(async (url, options) => {
    if (String(url).startsWith('https://translate.yandex.net/')) return { ok: false, status: 500, text: async () => '' };
    const model = JSON.parse(options.body).model;
    models.push(model);
    return model.endsWith('/first')
      ? routerReply({ definition: 'partial', translation: '', sentenceTranslation: '' })
      : routerReply({ definition: 'valid definition', translation: 'привет', sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' });
  });
  const result = await api.retranslate(message, null, configured(api));
  assert.deepEqual(models, ['provider/first', 'provider/second']);
  assert.equal(result.definition, '');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
  assert.equal(result.alignedSentence, 'привет');
});

test('lookup without a sentence never makes provider requests, even without a dictionary entry', async () => {
  let calls = 0;
  const api = setup(async () => { calls++; return assert.fail('No network request expected'); });
  const result = await api.lookup({ word: 'hello' }, { definition: 'greeting', translation: 'привет' }, configured(api));
  const missing = await api.lookup({ word: 'hello' }, null, configured(api));
  assert.equal(calls, 0);
  assert.equal(result.definition, 'greeting');
  assert.equal(result.translation, 'привет');
  assert.equal(missing.definition, '');
  assert.equal(missing.translation, '');
});

test('OpenRouter request timeout proceeds to next model', async () => {
  const models = [];
  const api = setup(async (url, options) => {
    if (String(url).startsWith('https://translate.yandex.net/')) return { ok: false, status: 503, text: async () => '' };
    const model = JSON.parse(options.body).model;
    models.push(model);
    if (model.endsWith('/first')) {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }
    return routerReply({ definition: 'definition', translation: 'перевод', sentenceTranslation: 'перевод фразы', alignedSentence: 'перевод' });
  });
  const result = await api.retranslate(message, null, configured(api));
  assert.deepEqual(models, ['provider/first', 'provider/second']);
  assert.equal(result.alignedSentence, 'перевод');
});

test('Yandex failure never starts OpenRouter, even with credentials and missing dictionary fields', async () => {
  for (const entry of [null, { definition: 'local', translation: 'местный' }]) {
    const calls = [];
    const api = setup(async url => {
      calls.push(String(url));
      assert.match(String(url), /^https:\/\/translate\.yandex\.net\//);
      return { ok: false, status: 500, text: async () => '' };
    });
    const result = await api.lookup(message, entry, configured(api));
    assert.equal(calls.length, entry ? 1 : 2);
    assert.equal(result.definition, entry?.definition || '');
    assert.equal(result.translation, entry?.translation || '');
    assert.equal(result.sentenceTranslation, '');
    assert.match(result.warning, /Yandex sentence translation unavailable/);
    assert.ok(!result.warning.includes('OpenRouter'));
    assert.ok(!result.warning.includes('secret'));
  }
});

test('successful Yandex lookup never starts OpenRouter to fill missing dictionary data or alignment', async () => {
  const calls = [];
  const api = setup(async url => {
    calls.push(String(url));
    assert.match(String(url), /^https:\/\/translate\.yandex\.net\//);
    return yandexReply(calls.length === 1 ? 'Скажи привет.' : 'привет');
  });
  const result = await api.lookup(message, null, configured(api));
  assert.equal(calls.length, 2);
  assert.equal(result.definition, '');
  assert.equal(result.translation, 'привет');
  assert.equal(result.alignedSentence, '');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
});

test('definition fallback keeps card and export data populated without replacing contextual explanations', async () => {
  const api = setup(async () => { throw new Error('offline'); });
  const gloss = await api.lookup(message, { glosses: ['local gloss'], senses: [{ definition: 'local sense' }] }, configured(api));
  assert.equal(gloss.definition, 'local gloss');
  const sense = await api.lookup({ word: 'hello' }, { senses: [{ translations: ['привет'] }, { definition: 'local sense' }] }, api.settings());
  assert.equal(sense.definition, 'local sense');
  const online = setup(async () => yandexReply());
  const translated = await online.lookup(message, { glosses: ['local gloss'], translation: 'привет' }, configured(online));
  assert.equal(translated.definition, 'local gloss');
  assert.equal(translated.sentenceTranslation, 'Скажи привет.');
});

test('explicit retranslation bypasses Yandex, includes previous variants and preserves dictionary fields', async () => {
  const calls = [];
  const api = setup(async (url, options) => {
    calls.push({ url: String(url), body: JSON.parse(options.body) });
    return routerReply({ sentenceTranslation: 'Произнеси приветствие.', alignedSentence: 'приветствие' });
  });
  const result = await api.retranslate({ ...message, previousTranslations: ['Скажи привет.'] }, { definition: 'greeting', translation: 'привет', senses: [{ translations: ['здравствуйте'] }] }, configured(api));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  const data = JSON.parse(calls[0].body.messages[1].content);
  assert.deepEqual(data.requested, ['sentenceTranslation', 'alignedSentence']);
  assert.deepEqual(data.previousTranslations, ['Скажи привет.']);
  assert.equal(result.definition, 'greeting');
  assert.equal(result.translation, 'привет');
  assert.equal(result.senses[0].translations[0], 'здравствуйте');
  assert.equal(result.sentenceTranslation, 'Произнеси приветствие.');
  assert.equal(result.alignedSentence, 'приветствие');
});

test('explicit retranslation fails clearly without credentials or sentence, and never silently falls back', async () => {
  const api = setup(() => assert.fail('No network request expected'));
  await assert.rejects(api.retranslate(message, {}, api.settings()), /translation API key and model/);
  await assert.rejects(api.retranslate({ word: 'hello' }, {}, configured(api)), /Sentence is required/);
  const offline = setup(async () => { throw new Error('offline'); });
  await assert.rejects(offline.retranslate(message, {}, configured(offline)), /offline/);
});

test('model-list settings normalize and reject malformed or excessive lists', () => {
  const api = setup(() => assert.fail('No request expected'));
  assert.deepEqual(Array.from(api.settings(config).openRouterModels), ['provider/first', 'provider/second']);
  assert.deepEqual(Array.from(api.settings({ openRouterModel: 'provider/one;provider/one' }).openRouterModels), ['provider/one']);
  assert.deepEqual(Array.from(api.settings({ openRouterModel: 'deepseek-v4-flash:free; qwen3.7-max:free' }).openRouterModels), ['deepseek-v4-flash:free', 'qwen3.7-max:free']);
  assert.deepEqual(Array.from(api.settings({ openRouterModel: 'mimo-v2.6-flash:free, deepseek-v4.1-flash:free' }).openRouterModels), ['mimo-v2.6-flash:free', 'deepseek-v4.1-flash:free']);
  assert.deepEqual(Array.from(api.settings({ openRouterModel: '~recursive/flint-latest:free; recursive/flint-v1.1:free' }).openRouterModels), ['~recursive/flint-latest:free', 'recursive/flint-v1.1:free']);
  assert.throws(() => api.settings({ openRouterKey: {} }), /Invalid setting/);
  assert.throws(() => api.settings({ openRouterModel: 'x'.repeat(2049) }), /Invalid setting/);
  assert.throws(() => api.settings({ openRouterModel: 'bad model;provider/two' }), /Invalid model list: "bad model"/);
  assert.throws(() => api.settings({ openRouterModel: Array(18).fill('provider/model').join(';') }), /Invalid model list/);
});

test('TokenHarbor disables reasoning for plain and streaming retries without OpenRouter temperature settings', async () => {
  for (const streaming of [false, true]) {
    const requests = [];
    const api = setup(async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push({ url: String(url), body });
      const answer = { sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' };
      return streaming ? sseBody([
        'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(answer) } }] }) + '\n\n',
        'data: [DONE]\n\n'
      ]) : routerReply(answer);
    });
    const config = api.settings({ openRouterKey: 'thk_live_secret', openRouterModel: 'deepseek-v4.1-flash', translationUrl: 'https://tokenharbor.ai/v1' });
    await api[streaming ? 'retranslateStream' : 'retranslate']({ ...message, previousTranslations: ['Старый перевод.'] }, null, config, () => {});
    const { url, body } = requests[0];
    assert.equal(url, 'https://tokenharbor.ai/v1/chat/completions');
    assert.equal(body.reasoning.enabled, false);
    assert.equal('temperature' in body, false);
    assert.equal(body.stream, streaming ? true : undefined);
  }
});

test('TokenHarbor-style plain model IDs pass validation and retranslation targets the configured base URL', async () => {
  const requests = [];
  const api = setup(async (url, options) => {
    if (String(url).startsWith('https://translate.yandex.net/')) return { ok: false, status: 503, text: async () => '' };
    const body = JSON.parse(options.body);
    requests.push({ url: String(url), model: body.model });
    if (body.model === 'deepseek-v4.1-flash') return { ok: false, status: 429, text: async () => '' };
    return routerReply({ sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' });
  });
  const tokenConfig = { openRouterKey: 'thk_live_secret', openRouterModel: 'deepseek-v4.1-flash; qwen3.7-max', translationUrl: 'https://tokenharbor.ai/v1' };
  const result = await api.retranslate(message, null, api.settings(tokenConfig));
  assert.deepEqual(requests.map(request => request.model), ['deepseek-v4.1-flash', 'qwen3.7-max']);
  assert.ok(requests.every(request => request.url === 'https://tokenharbor.ai/v1/chat/completions'));
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
});

test('full chat-completions URL is used as-is, empty URL falls back to OpenRouter and bad URLs are rejected', async () => {
  const api = setup(() => assert.fail('No request expected'));
  assert.equal(api.settings({ translationUrl: 'https://tokenharbor.ai/v1/chat/completions' }).translationUrl, 'https://tokenharbor.ai/v1/chat/completions');
  assert.equal(api.settings({ translationUrl: '' }).translationUrl, 'https://openrouter.ai/api/v1/chat/completions');
  assert.throws(() => api.settings({ translationUrl: 'tokenharbor.ai/v1' }), /Invalid translation API URL/);
  assert.throws(() => api.settings({ translationUrl: 'ftp://tokenharbor.ai/v1' }), /Invalid translation API URL/);
});

test('legacy completions URL is normalized to the chat completions endpoint for tilde-alias models', async () => {
  const requests = [];
  const api = setup(async (url, options) => {
    requests.push({ url: String(url), model: options && JSON.parse(options.body).model });
    return routerReply({ sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' });
  });
  const result = await api.retranslate(message, null, api.settings({ openRouterKey: 'sk-or-secret', openRouterModel: '~recursive/flint-latest:free', translationUrl: 'https://openrouter.ai/api/v1/completions' }));
  assert.deepEqual(requests.map(request => request.url), ['https://openrouter.ai/api/v1/chat/completions']);
  assert.equal(requests[0].model, '~recursive/flint-latest:free');
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
});

test('chat request omits max_tokens so reasoning models accept it, and rotation still works', async () => {
  const bodies = [];
  const api = setup(async (url, options) => {
    if (String(url).startsWith('https://translate.yandex.net/')) return { ok: false, status: 503, text: async () => '' };
    const body = JSON.parse(options.body);
    bodies.push(body);
    if (body.model === 'deepseek-v4.1-flash') return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model." } }) };
    return routerReply({ sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' });
  });
  const tokenConfig = { openRouterKey: 'thk_live_secret', openRouterModel: 'deepseek-v4.1-flash; qwen3.7-max', translationUrl: 'https://tokenharbor.ai/v1' };
  const result = await api.retranslate(message, null, api.settings(tokenConfig));
  assert.ok(bodies.every(body => !('max_tokens' in body)), 'request body must not contain max_tokens');
  assert.deepEqual(bodies.map(body => body.model), ['deepseek-v4.1-flash', 'qwen3.7-max']);
  assert.equal(result.sentenceTranslation, 'Скажи привет.');
});

test('retranslation error includes the API error message from the response body', async () => {
  const api = setup(async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens'" } }) }));
  await assert.rejects(api.retranslate(message, null, api.settings({ openRouterKey: 'k', openRouterModel: 'qwen3.7-max', translationUrl: 'https://tokenharbor.ai/v1' })), /HTTP error 400: Unsupported parameter/);
});

function sseBody(lines) {
  const queue = lines.map(line => new TextEncoder().encode(line));
  return { ok: true, body: { getReader() { return { read: async () => queue.length ? { done: false, value: queue.shift() } : { done: true } }; } } };
}

test('streaming retranslate sends stream:true, emits partial content per SSE delta and returns the parsed answer', async () => {
  const partials = [];
  const api = setup(async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.stream, true);
    assert.ok(!('max_tokens' in body));
    return sseBody([
      'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"sentenceTranslation\\": \\"Скажи"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" привет\\", \\"alignedSentence\\": \\"привет\\"}"}}]}\n\n',
      'data: [DONE]\n\n'
    ]);
  });
  const answer = await api.retranslateStream(message, null, api.settings({ openRouterKey: 'k', openRouterModel: 'qwen3.7-max', translationUrl: 'https://tokenharbor.ai/v1' }), partial => partials.push(partial));
  assert.deepEqual(partials.map(partial => partial.content), [
    '{"sentenceTranslation": "Скажи',
    '{"sentenceTranslation": "Скажи привет", "alignedSentence": "привет"}'
  ]);
  assert.equal(answer.sentenceTranslation, 'Скажи привет');
  assert.equal(answer.alignedSentence, 'привет');
});

test('streaming processes split UTF-8 SSE data and a final event without a newline', async () => {
  const partials = [];
  const payload = 'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ sentenceTranslation: 'Привет.', alignedSentence: 'привет' }) } }] });
  const bytes = new TextEncoder().encode(payload);
  const api = setup(async () => ({ ok: true, body: { getReader() {
    let offset = 0;
    return { read: async () => {
      if (offset >= bytes.length) return { done: true };
      const end = Math.min(offset + 7, bytes.length);
      const value = bytes.slice(offset, end); offset = end;
      return { done: false, value };
    } };
  } } }));
  const answer = await api.retranslateStream(message, null, api.settings({ openRouterKey: 'k', openRouterModel: 'qwen3.7-max' }), partial => partials.push(partial));
  assert.equal(answer.sentenceTranslation, 'Привет.');
  assert.equal(answer.alignedSentence, 'привет');
  assert.deepEqual(partials.map(partial => partial.content), [JSON.stringify({ sentenceTranslation: 'Привет.', alignedSentence: 'привет' })]);
});

test('streaming falls back to the plain answer when the API ignores stream and returns a single JSON body', async () => {
  const api = setup(async () => ({ ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify({ sentenceTranslation: 'Скажи привет.', alignedSentence: 'привет' }) } }] }) }));
  const answer = await api.retranslateStream(message, null, api.settings({ openRouterKey: 'k', openRouterModel: 'qwen3.7-max', translationUrl: 'https://tokenharbor.ai/v1' }), () => {});
  assert.equal(answer.sentenceTranslation, 'Скажи привет.');
});


test('streaming API errors rotate fallback models and surface the provider error when all fail', async () => {
  const requests = [];
  let failAll = false;
  const api = setup(async (_url, options) => {
    const { model } = JSON.parse(options.body);
    requests.push(model);
    if (failAll || model === 'provider/first') return sseBody(['data: {"error":{"message":"quota exceeded"}}\n\n']);
    return sseBody(['data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ sentenceTranslation: 'Привет.', alignedSentence: 'привет' }) } }] }) + '\n\ndata: [DONE]\n\n']);
  });
  assert.equal((await api.retranslateStream(message, null, configured(api), () => {})).sentenceTranslation, 'Привет.');
  assert.deepEqual(requests, ['provider/first', 'provider/second']);
  failAll = true;
  await assert.rejects(api.retranslateStream(message, null, configured(api), () => {}), /quota exceeded/);
});

test('streaming rejects empty, incomplete and oversized responses and cancels the reader', async () => {
  const valid = 'data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ sentenceTranslation: 'Привет.', alignedSentence: 'привет' }) } }] }) + '\n\ndata: [DONE]\n\n';
  for (const [source, error] of [
    ['data: [DONE]\n\n', /invalid or incomplete/],
    ['data: {"choices":[{"delta":{"content":"{"}}]}\n\n', /invalid or incomplete/],
    ['x'.repeat(1024 * 1024 + 1), /response too large/],
    [valid + 'data: {"error":{"message":"ignore after done"}}\n\n', null]
  ]) {
    let cancelled = false, released = false, read = false;
    const api = setup(async () => ({ ok: true, body: { getReader: () => ({
      read: async () => { if (read) return { done: true }; read = true; return { value: new TextEncoder().encode(source), done: false }; },
      cancel: async () => { cancelled = true; }, releaseLock: () => { released = true; }
    }) } }));
    const request = api.retranslateStream(message, null, configured(api, { openRouterKey: 'key', openRouterModel: 'model' }), () => {});
    if (error) await assert.rejects(request, error);
    else assert.equal((await request).sentenceTranslation, 'Привет.');
    assert.equal(cancelled, true);
    assert.equal(released, true);
  }
});

test('model fills only missing fields and Yandex marks the inflected phrase', async () => {
  const requests = [];
  const api = setup(async (url, options) => {
    if (options.body) {
      requests.push(JSON.parse(options.body));
      return routerReply({ translation: 'торчать', definition: 'remote' });
    }
    requests.push(new URL(url).searchParams.get('text'));
    return yandexReply('Он <b>торчит</b>.');
  });
  const result = await api.lookup({ word: 'stick out', surface: 'sticking out', sentence: 'It is sticking out.' },
    { definition: 'local' }, configured(api, { ...config, wordProvider: 'model' }));
  assert.ok(requests.includes('It is <b>sticking out</b>.'));
  assert.equal(result.definition, 'local');
  assert.equal(result.translation, 'торчать');
  assert.deepEqual([...result.modelFields], ['translation']);
});

test('role-specific model lists and prompts work without a global model and tolerate a partial failure', async () => {
  const requests = [];
  const api = setup(async (url, options) => {
    if (!options.body) return yandexReply();
    const { model, messages } = JSON.parse(options.body);
    const { requested } = JSON.parse(messages[1].content);
    requests.push({ model, requested, prompt: messages[0].content });
    if (model === 'bad') return routerReply({ definition: '' });
    return routerReply(Object.fromEntries(requested.map(field => [field, 'result-' + field])));
  });
  const settings = api.settings({ openRouterKey: 'key', wordProvider: 'model',
    translationModels: 'translator', definitionModels: 'bad; teacher', phraseModels: 'linguist',
    translationPrompt: 'short translations', definitionPrompt: 'easy definitions', phrasePrompt: 'simple examples',
    contextPrompt: 'describe the clues', grammarPrompt: 'describe the tense' });
  const result = await api.lookup(message, null, settings);
  assert.equal(result.translation, 'result-translation');
  assert.equal(result.definition, 'result-definition');
  assert.deepEqual([...result.modelFields], ['translation', 'definition']);
  assert.equal(result.phraseModelReady, true);
  assert.match(requests.find(r => r.model === 'translator').prompt, /short translations/);
  assert.match(requests.find(r => r.model === 'teacher').prompt, /easy definitions/);
  await api.retranslate(message, null, settings);
  assert.equal(requests.at(-1).model, 'translator');
  assert.match(requests.at(-1).prompt, /short translations/);
  const context = await api.explainContext(message, settings);
  assert.equal(requests.at(-1).model, 'teacher');
  assert.match(requests.at(-1).prompt, /describe the clues/);
  assert.equal(context.explanation, 'result-explanation');
  assert.equal(context.lemma, 'result-lemma');
  assert.equal(context.inflection, 'result-inflection');
  assert.equal((await api.explainGrammar(message, settings)).grammar, 'result-grammar');
  assert.equal(requests.at(-1).model, 'linguist');
  assert.match(requests.at(-1).prompt, /describe the tense/);
  await api.explainPhrase({ word: 'end up', sentence: 'We ended up here.' }, settings);
  assert.equal(requests.at(-1).model, 'linguist');
  assert.match(requests.at(-1).prompt, /simple examples/);
  const partial = await api.lookup(message, null, api.settings({ ...settings, definitionModels: 'bad' }));
  assert.equal(partial.translation, 'result-translation');
  assert.equal(partial.definition, '');
  assert.match(partial.warning, /definition/);
});

test('analysis needs a sentence, valid settings and a complete structured answer; preview exposes morphology', async () => {
  let calls = 0;
  const api = setup(async () => { calls++; return routerReply({ explanation: 'incomplete' }); });
  const local = api.localResult({ word: 'went' }, { lemma: 'go', inflection: 'past' });
  assert.deepEqual([local.lemma, local.surface, local.inflection], ['go', 'went', 'past']);
  assert.equal(api.localResult({ word: 'walked' }, { word: 'walk' }).lemma, 'walk');
  assert.throws(() => api.settings({ phraseModels: 'not valid' }), /model list/);
  assert.throws(() => api.settings({ grammarPrompt: 'x'.repeat(4097) }), /grammarPrompt/);
  await assert.rejects(api.explainContext(message, api.settings()), /API key and model/);
  await assert.rejects(api.explainGrammar({ word: 'hello' }, configured(api)), /Sentence/);
  assert.equal(calls, 0);
  await assert.rejects(api.explainContext(message, configured(api)), /invalid or incomplete/);
  assert.equal(calls, 2);
});

test('phrasal analysis uses context, retries incomplete explanations and respects component settings', async () => {
  const phrase = { word: 'end up', surface: 'ended up', sentence: 'We ended up staying until eight.' };
  const requests = [];
  const api = setup(async (url, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    const fields = JSON.parse(request.messages[1].content).requested;
    return routerReply(requests.length === 1 ? { verbMeaning: 'закончиться' } : Object.fromEntries(fields.map(field => [field, field])));
  });
  for (const settings of [{}, { ...config, componentMode: 'off' }, { ...config, componentMode: 'words' }]) {
    assert.ok((await api.explainPhrase(phrase, api.settings(settings))).disabled);
  }
  assert.equal(requests.length, 0);
  const answer = await api.explainPhrase(phrase, configured(api));
  assert.equal(requests.length, 2);
  assert.equal(answer.particleRole, 'particleRole');
  const data = JSON.parse(requests[0].messages[1].content);
  assert.equal(data.surface, 'ended up');
  assert.equal(data.sentence, phrase.sentence);
  assert.match(requests[0].messages[0].content, /never force a separate translation/);
});
