const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('extension/anki.js', 'utf8');
const webm = Buffer.from('\x1a\x45\xdf\xa3webm audio', 'binary').toString('base64');

function response(result, error = null) {
  return { ok: true, json: async () => ({ result, error }) };
}
function setup(fetch = async (_, options) => {
  const { action } = JSON.parse(options.body);
  if (action === 'canAddNotesWithErrorDetail') return response([{ canAdd: true }]);
  if (action === 'guiEditNote') return response(null);
  assert.equal(action, 'addNote');
  return response(12345);
}, storage = {}) {
  const calls = [];
  const timers = new Map();
  let id = 0;
  const context = {
    browser: { storage: { local: {
      async get(key) { return { [key]: storage[key] }; },
      async set(values) { Object.assign(storage, values); }
    } } },
    AbortController, atob, crypto: { randomUUID: () => 'fixture-' + ++id },
    fetch: async (url, options) => { calls.push({ url, options, payload: JSON.parse(options.body) }); return fetch(url, options); },
    setTimeout(fn, delay) { const key = ++id; timers.set(key, { fn, delay }); return key; },
    clearTimeout(key) { timers.delete(key); }
  };
  vm.runInNewContext(source, context);
  return { anki: context.SubplayerAnki, calls, timers };
}

test('Anki export preserves edited Lapis fields, metadata, escaped HTML and normalized tags', async () => {
  const { anki, calls, timers } = setup();
  const result = await anki.exportNote({
    word: 'Hello', sentence: 'Say HELLO <now>', definition: '<script>` ${edited} & "quote"</script>',
    translation: '<привет>', sentenceTranslation: 'Скажи [привет] <сейчас>',
    source: 'A <video>', url: 'javascript:alert("x")', tags: ['mine', 'two words', 'mine', '  ']
  }, {
    word: 'different lemma', ipa: '/həˈləʊ/', level: 'A1', pos: 'interjection', labels: ['formal', 'two words'],
    forms: ['hellos', '<form>'], senses: [{ pos: 'noun', translations: ['приветствие', '<translation>'] }, { translations: [] }],
    glosses: ['greeting <definition>']
  }, { ankiDeck: 'Custom deck', ankiModel: 'Lapis copy', ankiKey: 'secret' });
  assert.equal(result.word, 'Hello');
  assert.equal(result.exported, true);
  assert.equal(result.noteId, 12345);
  assert.match(result.warning, /pronunciation unavailable/);
  assert.equal(calls.length, 2);
  const { url, options, payload } = calls[1];
  assert.deepEqual(calls[0].payload, { action: 'canAddNotesWithErrorDetail', version: 6, key: 'secret', params: { notes: [payload.params.note] } });
  assert.equal(url, 'http://127.0.0.1:8765');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['Content-Type'], 'application/json');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.redirect, 'error');
  assert.equal(payload.version, 6);
  assert.equal(payload.action, 'addNote');
  assert.equal(payload.key, 'secret');
  const note = payload.params.note;
  assert.equal(note.deckName, 'Custom deck');
  assert.equal(note.modelName, 'Lapis copy');
  assert.deepEqual(note.tags, ['subplayer', 'A1', 'interjection', 'formal', 'two_words', 'mine']);
  assert.deepEqual(note.fields, {
    Expression: 'Hello', ExpressionFurigana: 'Hello', ExpressionReading: '/həˈləʊ/',
    MainDefinition: '<div>&lt;script&gt;&#96; &#36;{edited} &amp; &quot;quote&quot;&lt;/script&gt;</div>',
    Glossary: '<div><b>&lt;привет&gt;</b><br>Скажи <b>привет</b> &lt;сейчас&gt;</div><ol><li><i>noun</i> приветствие, &lt;translation&gt;</li></ol><ol><li>greeting &lt;definition&gt;</li></ol>',
    Sentence: 'Say <b>HELLO</b> &lt;now&gt;', Frequency: 'CEFR A1',
    MiscInfo: '<b>&lt;привет&gt;</b><br>Скажи <b>привет</b> &lt;сейчас&gt;<br>Forms: hellos, &lt;form&gt;<div>A &lt;video&gt;</div><div>javascript:alert(&quot;x&quot;)</div>'
  });
  assert.equal('audio' in note, false);
  assert.equal('picture' in note, false);
  assert.equal(timers.size, 0);
});

test('Anki export maps optional pronunciation, video audio and picture to separate fields', async () => {
  const { anki, calls } = setup();
  const pronunciation = Buffer.from('mp3 fixture').toString('base64');
  const picture = Buffer.from('jpeg fixture').toString('base64');
  const result = await anki.exportNote({ word: '../hello', videoAudio: webm, picture }, { audio: pronunciation });
  assert.equal('warning' in result, false);
  const note = calls[1].payload.params.note;
  assert.equal(note.deckName, 'Mining');
  assert.equal(note.modelName, 'Lapis');
  assert.equal('key' in calls[0].payload, false);
  assert.equal(note.audio.length, 2);
  assert.deepEqual(note.audio.map(item => ({ data: item.data, fields: item.fields })), [
    { data: pronunciation, fields: ['ExpressionAudio'] }, { data: webm, fields: ['SentenceAudio'] }
  ]);
  assert.match(note.audio[0].filename, /^enghelper_[a-z0-9_-]+\.mp3$/i);
  assert.match(note.audio[1].filename, /^subplayer_[a-z0-9_-]+\.webm$/i);
  assert.deepEqual(note.picture[0].fields, ['Picture']);
  assert.equal(note.picture[0].data, picture);
  assert.match(note.picture[0].filename, /^subplayer_[a-z0-9_-]+\.jpg$/i);
});

test('Anki exports indexed Wikimedia pronunciation on demand without changing captured sentence audio', async () => {
  const { anki, calls } = setup();
  const audioUrl = 'https://upload.wikimedia.org/wikipedia/commons/transcoded/a/ab/En-us-hello.ogg/En-us-hello.ogg.mp3';
  const result = await anki.exportNote({ word: 'hello', videoAudio: webm }, { audioUrl });
  assert.equal('warning' in result, false);
  const audio = calls[1].payload.params.note.audio;
  assert.equal(audio[0].url, audioUrl);
  assert.deepEqual(audio[0].fields, ['ExpressionAudio']);
  assert.equal(audio[1].data, webm);
  assert.deepEqual(audio[1].fields, ['SentenceAudio']);
  for (const url of ['http://upload.wikimedia.org/wikipedia/commons/a.mp3', 'https://upload.wikimedia.org.evil.test/wikipedia/commons/a.mp3', 'file:///etc/passwd', 'https://upload.wikimedia.org/wikipedia/commons/a.mp3?redirect=1']) {
    const skipped = await anki.exportNote({ word: 'hello' }, { audioUrl: url });
    assert.match(skipped.warning, /pronunciation unavailable/);
    assert.equal('audio' in calls.at(-1).payload.params.note, false);
  }
});

test('Anki export permits missing video capture and safely escapes unmatched sentence text', async () => {
  const { anki, calls } = setup();
  await anki.exportNote({ word: 'word', sentence: '<no match> ` ${x}', videoAudio: '', picture: '' });
  const note = calls[1].payload.params.note;
  assert.equal(note.fields.Sentence, '&lt;no match&gt; &#96; &#36;{x}');
  assert.equal('audio' in note, false);
  assert.equal('picture' in note, false);
});

test('Anki export accepts a missing dictionary entry and marks only whole case-insensitive words or phrases', async () => {
  const { anki, calls } = setup();
  const examples = [
    ['he', 'the theme; HE said hello.', 'the theme; <b>HE</b> said hello.'],
    ['he', 'the theme', 'the theme'],
    ['can', "can't can-can CAN!", 'can&#39;t can-can <b>CAN</b>!'],
    ['take off', 'We TAKE OFF now.', 'We <b>TAKE OFF</b> now.'],
    ['a+b', 'Use a+b, not aaab.', 'Use <b>a+b</b>, not aaab.'],
    ['он', 'слон, ОН!', 'слон, <b>ОН</b>!']
  ];
  for (const [word, sentence, marked] of examples) {
    const result = await anki.exportNote({ word, sentence }, null);
    assert.equal(result.exported, true);
    assert.match(result.warning, /pronunciation unavailable/);
    assert.equal(calls.at(-1).payload.params.note.fields.Sentence, marked);
  }
});

test('Anki export validates words and attachment type, base64, size and WebM signature before requests', async () => {
  const { anki, calls } = setup();
  for (const word of ['', '   ', 'x'.repeat(257)]) await assert.rejects(anki.exportNote({ word }), /word/);
  for (const videoAudio of [null, 1, 'not base64!', 'data:audio/webm;base64,' + webm, 'AAA', 'A===', 'AAAA', 'A'.repeat(650 * 1024 + 4)]) {
    await assert.rejects(anki.exportNote({ word: 'word', videoAudio }), /videoAudio/);
  }
  for (const picture of [1, 'not base64!', 'A'.repeat(700 * 1024 + 4)]) {
    await assert.rejects(anki.exportNote({ word: 'word', picture }), /picture/);
  }
  await assert.rejects(anki.exportNote({ word: 'word' }, { audio: 'not base64!' }), /pronunciation/);
  assert.equal(calls.length, 0);
});

test('Anki status checks version 6 and passes the configured API key', async () => {
  const { anki, calls, timers } = setup(async () => ({ ok: true, json: async () => ({ result: 6, error: null }) }));
  const status = await anki.status({ ankiKey: 'secret' });
  assert.equal(status.available, true);
  assert.equal(status.version, 6);
  assert.deepEqual(calls[0].payload, { action: 'version', version: 6, params: {}, key: 'secret' });
  assert.equal(timers.size, 0);
  for (const version of [5, null, '6']) {
    const old = setup(async () => ({ ok: true, json: async () => ({ result: version, error: null }) }));
    await assert.rejects(old.anki.status(), /version 6 or newer/);
  }
});

test('AnkiConnect API, HTTP, malformed JSON/envelope and network failures never report success or retry', async () => {
  const cases = [
    [async () => ({ ok: true, json: async () => ({ result: null, error: 'duplicate note' }) }), /AnkiConnect: duplicate note/],
    [async () => ({ ok: false, status: 403 }), /AnkiConnect: HTTP 403/],
    [async () => ({ ok: true, json: async () => { throw new Error('Invalid JSON'); } }), /AnkiConnect: Invalid JSON/],
    [async () => ({ ok: true, json: async () => ({ result: 123 }) }), /AnkiConnect: Invalid response/],
    [async () => { throw new Error('Failed to fetch'); }, /AnkiConnect: Failed to fetch/]
  ];
  for (const [fetch, expected] of cases) {
    const { anki, calls, timers } = setup(fetch);
    await assert.rejects(anki.exportNote({ word: 'word' }), expected);
    assert.equal(calls.length, 1);
    assert.equal(timers.size, 0);
  }
  for (const result of [null, '123', 0, -1, 1.5]) {
    const { anki } = setup(async (_, options) => response(JSON.parse(options.body).action === 'addNote' ? result : [{ canAdd: true }]));
    await assert.rejects(anki.exportNote({ word: 'word' }), /Invalid note id/);
  }
});

test('Anki rejects duplicates and malformed checks before sending media or replacing the saved note', async () => {
  for (const result of [[{ canAdd: false, error: 'duplicate note' }], [], null, [false], [{ canAdd: 'yes' }]]) {
    const storage = { subplayerLastNoteId: 789 };
    const { anki, calls } = setup(async () => response(result), storage);
    await assert.rejects(anki.exportNote({ word: 'hello', videoAudio: webm, picture: 'YWJj' }), /duplicate note|Invalid duplicate check/);
    assert.equal(calls.length, 1);
    const [note] = calls[0].payload.params.notes;
    assert.equal(note.fields.Expression, 'hello');
    assert.equal('audio' in note || 'picture' in note, false);
    assert.equal(storage.subplayerLastNoteId, 789);
  }
});

test('Anki exports a clickable escaped timestamp and edits the saved note after restart', async () => {
  const storage = {};
  const { anki, calls } = setup(undefined, storage);
  await anki.exportNote({ word: 'hello', url: 'https://example.com/watch?v=abc&t=21s' });
  assert.equal(calls[1].payload.params.note.fields.MiscInfo, '<div><a href="https://example.com/watch?v=abc&amp;t=21s">https://example.com/watch?v=abc&amp;t=21s</a></div>');
  assert.deepEqual(storage, { subplayerLastNoteId: 12345 });
  const restarted = setup(undefined, storage);
  const result = await restarted.anki.editLast({ ankiKey: 'secret' });
  assert.equal(result.opened, true);
  assert.equal(result.noteId, 12345);
  assert.deepEqual(restarted.calls.map(call => call.payload), [{ action: 'guiEditNote', version: 6, key: 'secret', params: { note: 12345 } }]);
});

test('Edit last refuses missing or invalid IDs and surfaces Anki errors', async () => {
  for (const subplayerLastNoteId of [undefined, '123', -1, 0, 1.2]) {
    const { anki, calls } = setup(undefined, { subplayerLastNoteId });
    await assert.rejects(anki.editLast(), /No previous/);
    assert.equal(calls.length, 0);
  }
  const { anki } = setup(async () => response(null, 'note not found'), { subplayerLastNoteId: 55 });
  await assert.rejects(anki.editLast(), /AnkiConnect: note not found/);
});

test('Storage failure does not turn a successful export into a retry or edit an older note', async () => {
  const { anki, calls } = setup(undefined, Object.freeze({ subplayerLastNoteId: 77 }));
  const result = await anki.exportNote({ word: 'hello' });
  assert.equal(result.exported, true);
  assert.match(result.warning, /Could not save/);
  await anki.editLast();
  assert.deepEqual(calls.at(-1).payload.params, { note: 12345 });
});

test('AnkiConnect aborts requests at the timeout and clears the timer', async () => {
  const { anki, calls, timers } = setup((url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('Aborted')));
  }));
  const pending = anki.exportNote({ word: 'word' });
  assert.equal(timers.size, 1);
  const timer = [...timers.values()][0];
  assert.equal(timer.delay, 20000);
  timer.fn();
  await assert.rejects(pending, /AnkiConnect: Request timed out/);
  assert.equal(calls[0].options.signal.aborted, true);
  assert.equal(timers.size, 0);
});
