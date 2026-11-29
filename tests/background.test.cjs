const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(sendNativeMessage) {
  let listener;
  const browser = {
    runtime: { id: 'subplayer@enghelper.local', sendNativeMessage, onMessage: { addListener(fn) { listener = fn; } } },
    browserAction: { onClicked: { addListener() {} } },
    commands: { onCommand: { addListener() {} } }
  };
  vm.runInNewContext(fs.readFileSync('extension/background.js', 'utf8'), { browser });
  return message => listener(message, { id: browser.runtime.id });
}

test('background bounds native concurrency and reports bridge errors', async () => {
  const resolvers = [];
  const send = setup(() => new Promise(resolve => resolvers.push(resolve)));
  const requests = Array.from({ length: 4 }, () => send({ action: 'status' }));
  assert.equal((await send({ action: 'status' })).ok, false);
  resolvers.forEach(resolve => resolve({ ok: true }));
  await Promise.all(requests);
  const failing = setup(() => Promise.reject(new Error('host missing')));
  assert.match((await failing({ action: 'lookup', word: 'hello' })).error, /host missing/);
  assert.equal(send({ action: 'shell' }), undefined);
});

test('background caches successful contextual lookups but never exports', async () => {
  let calls = 0;
  const send = setup(async () => { calls++; return { ok: true, result: { definition: 'test' } }; });
  await send({ action: 'lookup', word: 'hello', sentence: 'Say hello' });
  await send({ action: 'lookup', word: 'hello', sentence: 'Say hello' });
  assert.equal(calls, 1);
  await send({ action: 'lookup', word: 'hello', sentence: 'Another hello' });
  assert.equal(calls, 2);
  await send({ action: 'export', word: 'hello' });
  await send({ action: 'export', word: 'hello' });
  assert.equal(calls, 4);
});
