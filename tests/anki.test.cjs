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
  let id = 0, time = 0;
  const context = {
    Date: { now: () => time },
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
  return { anki: context.SubplayerAnki, calls, timers, advance(ms) { time += ms; } };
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

const custom = {
  ankiModel: 'Custom Type',
  ankiFields: {
    Expression: 'Front', ExpressionFurigana: '', ExpressionReading: '', MainDefinition: 'Back', Glossary: '',
    Sentence: 'Example', Frequency: '', MiscInfo: '', Translation: 'Back', SentenceTranslation: 'Русский',
    Source: 'Source', URL: 'Source', ExpressionAudio: '', SentenceAudio: 'Clip', Picture: 'Image'
  }
};

function noteInfo(noteId, fields, tags = [], modelName = custom.ankiModel) {
  return { noteId, modelName, tags, fields: Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, { value }])) };
}

test('Anki duplicate search quotes mapped fields and returns only matching notes without HTML or unrelated fields', async () => {
  const { anki, calls } = setup(async (_, options) => {
    const { action } = JSON.parse(options.body);
    if (action === 'findNotes') return response([21, 22, 23]);
    assert.equal(action, 'notesInfo');
    return response([
      noteInfo(21, { Front: '<b>CAN&#39;T</b>', Example: 'I <b>can&#39;t</b> &amp; won’t.', Secret: 'hidden' }),
      noteInfo(22, { Front: 'cannot' }), noteInfo(23, { Front: "can't" }, [], 'Wrong type'), {}
    ]);
  });
  const matches = await anki.findNotes("can't", custom);
  assert.deepEqual(JSON.parse(JSON.stringify(matches)), [{ noteId: 21, word: "CAN'T", sentence: "I can't & won’t." }]);
  assert.equal(calls[0].payload.params.query, `"note:Custom Type" "Front:re:^(?:<[^>]+>)*(?:can't|can&#39;t)(?:<[^>]+>)*$"`);
  assert.deepEqual(calls[1].payload.params, { notes: [21, 22, 23] });
  const empty = setup(async () => response([]));
  assert.equal((await empty.anki.findNotes('a" OR * _')).length, 0);
  assert.equal(empty.calls.length, 1);
  assert.ok(empty.calls[0].payload.params.query.includes('a\\x{22} OR \\x{2a} _'));
  await assert.rejects(empty.anki.findNotes('  '), /word/);
  await assert.rejects(empty.anki.findNotes('word', { ankiFields: { Expression: '' } }), /Expression/);
});

test('Mapped add combines fields, omits disabled media, and can be undone once before expiry', async () => {
  let saved;
  const storage = { subplayerLastNoteId: 33 };
  const { anki, calls } = setup(async (_, options) => {
    const { action, params } = JSON.parse(options.body);
    if (action === 'canAddNotesWithErrorDetail') return response([{ canAdd: true }]);
    if (action === 'addNote') {
      const note = params.note;
      saved = noteInfo(34, {
        ...note.fields, Clip: '[sound:' + note.audio[0].filename + ']', Image: '<img src="' + note.picture[0].filename + '">', Empty: ''
      }, note.tags);
      return response(34);
    }
    if (action === 'notesInfo') return response([saved]);
    assert.equal(action, 'deleteNotes');
    return response(null);
  }, storage);
  const result = await anki.exportNote({
    word: 'hello', definition: 'greeting', sentence: 'Hello!', translation: 'привет', sentenceTranslation: '[Привет]!',
    source: 'movie', url: 'https://example.org', videoAudio: webm, picture: 'YWJj'
  }, { audio: 'YWJj' }, custom);
  assert.equal(result.warning, undefined);
  const note = calls[1].payload.params.note;
  assert.deepEqual(note.fields, {
    Front: 'hello', Back: '<div>greeting</div><br>привет', Example: '<b>Hello</b>!', Русский: '<b>Привет</b>!',
    Source: 'movie<br><a href="https://example.org">https://example.org</a>'
  });
  assert.deepEqual(calls[0].payload.params.notes[0].fields, note.fields);
  assert.deepEqual(note.audio.map(item => item.fields), [['Clip']]);
  assert.deepEqual(note.picture[0].fields, ['Image']);
  await assert.rejects(anki.undo('wrong token'), /expired/);
  assert.equal((await anki.undo(result.undoToken)).undone, true);
  assert.deepEqual(calls.at(-1).payload.params, { notes: [34] });
  assert.equal(storage.subplayerLastNoteId, 33);
  await assert.rejects(anki.undo(result.undoToken), /expired/);
});

test('Update last appends context and media, preserves unrelated fields and tags, and undo restores the original note', async () => {
  const original = { Front: 'word', Example: 'old', Back: 'manual definition', Clip: '[sound:old.webm]', Image: '<img src="old.jpg">' };
  let stored = noteInfo(45, original, ['existing']);
  const { anki, calls } = setup(async (_, options) => {
    const { action, params } = JSON.parse(options.body);
    if (action === 'notesInfo') return response([stored]);
    assert.equal(action, 'updateNote');
    const { id, fields, tags, audio, picture } = params.note;
    if (audio) fields.Clip += '[sound:' + audio[0].filename + ']';
    if (picture) fields.Image += '<img src="' + picture[0].filename + '">';
    stored = noteInfo(id, { ...original, ...fields }, tags);
    return response(null);
  }, { subplayerLastNoteId: 45 });
  const result = await anki.exportNote({
    word: 'word', updateNoteId: 'last', sentence: 'New word.', videoAudio: webm, picture: 'YWJj', tags: ['Film name']
  }, {}, custom);
  assert.equal(result.updated, true);
  assert.equal(result.noteId, 45);
  const patch = calls[1].payload.params.note;
  assert.deepEqual(patch.fields, { Example: 'old<br>New <b>word</b>.', Clip: original.Clip, Image: original.Image });
  assert.deepEqual(patch.tags, ['existing', 'subplayer', 'Film_name']);
  assert.deepEqual(patch.audio[0].fields, ['Clip']);
  assert.deepEqual(patch.picture[0].fields, ['Image']);
  await anki.undo(result.undoToken, custom);
  assert.deepEqual(calls.at(-1).payload.params.note, { id: 45, fields: original, tags: ['existing'] });
  assert.deepEqual(calls.map(item => item.payload.action), ['notesInfo', 'updateNote', 'notesInfo', 'updateNote']);
});

test('Anki refuses stale undo tokens, manual edits, mismatched note types and invalid update targets', async () => {
  const { anki, calls, advance } = setup(async (_, options) => {
    const { action } = JSON.parse(options.body);
    if (action === 'canAddNotesWithErrorDetail') return response([{ canAdd: true }]);
    if (action === 'addNote') return response(76);
    assert.equal(action, 'notesInfo');
    return response([noteInfo(76, { Expression: 'edited' }, ['subplayer'], 'Lapis')]);
  });
  const previous = await anki.exportNote({ word: 'old' });
  const last = await anki.exportNote({ word: 'new' });
  await assert.rejects(anki.undo(previous.undoToken), /superseded/);
  await assert.rejects(anki.undo(last.undoToken), /changed/);
  advance(15000);
  await assert.rejects(anki.undo(last.undoToken), /expired/);
  await assert.rejects(anki.exportNote({ word: 'new', updateNoteId: 76 }, {}, custom), /note type/);
  for (const id of [0, -2, '3', null, 1.5]) await assert.rejects(anki.exportNote({ word: 'new', updateNoteId: id }), /Invalid note id/);
  assert.equal(calls.length, 6);
});

test('Configured custom fields add escaped multiline text without affecting built-in mappings or quick export', async () => {
  const { anki, calls } = setup();
  const settings = { ...custom, ankiCustomFields: ['My notes', '空欄'] };
  await anki.exportNote({ word: 'walk', customFields: [{ field: 'My notes', value: '<b>walk</b>\n& learn' }, { field: '空欄', value: ' ' }] }, {}, settings);
  const fields = calls[1].payload.params.note.fields;
  assert.equal(fields.Front, 'walk');
  assert.equal(fields['My notes'], '&lt;b&gt;walk&lt;/b&gt;<br>&amp; learn');
  assert.equal(Object.hasOwn(fields, '空欄'), false);
  assert.deepEqual(calls[0].payload.params.notes[0].fields, fields);
  await anki.exportNote({ word: 'jump' }, {}, settings);
  assert.equal(Object.hasOwn(calls.at(-1).payload.params.note.fields, 'My notes'), false);
});

test('Custom Anki updates append only configured supplied values and do not overwrite other fields', async () => {
  const { anki, calls } = setup(async (_, options) => {
    const { action } = JSON.parse(options.body);
    return response(action === 'notesInfo' ? [noteInfo(5, { Front: 'walk', 'My notes': '<i>keep</i>', Another: 'untouched' })] : null);
  });
  const settings = { ...custom, ankiCustomFields: ['My notes', 'Another', 'Missing'] };
  await anki.exportNote({ word: 'walk', updateNoteId: 5, customFields: [{ field: 'My notes', value: 'new' }, { field: 'Another', value: '' }] }, {}, settings);
  assert.deepEqual(calls[1].payload.params.note.fields, { 'My notes': '<i>keep</i><br>new' });
  await assert.rejects(anki.exportNote({ word: 'walk', updateNoteId: 5, customFields: [{ field: 'Missing', value: 'new' }] }, {}, settings), /Custom Anki field not found: Missing/);
  for (const fields of [null, [{ field: 'Other', value: 'x' }], [{ field: 'Front', value: 'x' }], [{ field: 'My notes', value: 'x'.repeat(8193) }],
    [{ field: 'My notes', value: 'x' }, { field: 'My notes', value: 'y' }]]) {
    await assert.rejects(anki.exportNote({ word: 'walk', customFields: fields }, {}, { ...settings, ankiCustomFields: [...settings.ankiCustomFields, 'Front'] }), /Invalid custom Anki field/);
  }
  assert.deepEqual(calls.map(call => call.payload.action), ['notesInfo', 'updateNote', 'notesInfo']);
});

test('Only a lost preflight connection is queueable; last resolves to a stable id before going offline', async () => {
  const offline = setup(async () => { throw new Error('Failed to fetch'); }, { subplayerLastNoteId: 42 });
  await assert.rejects(offline.anki.exportNote({ word: 'word' }), { offline: true });
  await assert.rejects(offline.anki.exportNote({ word: 'word', updateNoteId: 'last' }), { offline: true, updateNoteId: 42 });
  const denied = setup(async () => response(null, 'invalid key'));
  await assert.rejects(denied.anki.exportNote({ word: 'word' }), error => !error.offline && /invalid key/.test(error.message));
  const lost = setup(async (_, options) => {
    const { action } = JSON.parse(options.body);
    if (action === 'canAddNotesWithErrorDetail') return response([{ canAdd: true }]);
    if (action === 'notesInfo') return response([noteInfo(42, { Sentence: 'old' }, [], 'Lapis')]);
    throw new Error('Connection lost');
  });
  for (const updateNoteId of [undefined, 42]) {
    await assert.rejects(lost.anki.exportNote({ word: 'word', sentence: 'A word.', updateNoteId }),
      error => !error.offline && /Connection lost/.test(error.message));
  }
});
