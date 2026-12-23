(function(root) {
  'use strict';

  function html(value) {
    return String(value || '').replace(/[&<>"'`$]/g, function(character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;', '$': '&#36;' }[character];
    });
  }
  async function request(action, params, settings) {
    let response;
    const controller = new root.AbortController();
    const timeout = root.setTimeout(function() { controller.abort(); }, 20000);
    try {
      const payload = { action: action, version: 6, params: params };
      if (settings.ankiKey) payload.key = settings.ankiKey;
      response = await root.fetch('http://127.0.0.1:8765', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal,
        credentials: 'omit', redirect: 'error'
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!data || !Object.prototype.hasOwnProperty.call(data, 'result') || !Object.prototype.hasOwnProperty.call(data, 'error')) throw new Error('Invalid response');
      if (data.error !== null) throw new Error(String(data.error));
      return data.result;
    } catch (error) {
      const detail = controller.signal.aborted ? 'Request timed out; check that Anki is responsive and AnkiConnect is enabled' :
        !response ? error.message + '; open Anki, enable AnkiConnect and check its localhost permission (127.0.0.1:8765)' : error.message;
      const failure = new Error('AnkiConnect: ' + detail);
      // A dropped response to addNote/updateNote may mean the write already succeeded.
      if (!response && ['canAddNotesWithErrorDetail', 'notesInfo', 'findNotes', 'version'].includes(action)) failure.offline = true;
      throw failure;
    } finally { root.clearTimeout(timeout); }
  }
  function markedSentence(sentence, word) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp("(^|[^\\p{L}\\p{N}'’-])(" + escaped + ")(?=$|[^\\p{L}\\p{N}'’-])", 'iu').exec(sentence);
    if (!match) return html(sentence);
    const at = match.index + match[1].length;
    return html(sentence.slice(0, at)) + '<b>' + html(match[2]) + '</b>' + html(sentence.slice(at + match[2].length));
  }
  function media(value, name, limit) {
    if (value === undefined || value === '') return '';
    if (typeof value !== 'string' || value.length > limit || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
      throw new Error('Invalid or oversized ' + name + ' base64');
    }
    if (name === 'videoAudio' && !root.atob(value.slice(0, 8)).startsWith('\x1a\x45\xdf\xa3')) throw new Error('videoAudio must be WebM');
    return value;
  }
  function checkedWord(value) {
    const word = String(value || '').trim();
    if (!word || word.length > 256) throw new Error('A word of at most 256 characters is required');
    return word;
  }
  function target(settings, source) {
    const field = settings.ankiFields?.[source];
    if (typeof field === 'string') return field.trim();
    return ['Translation', 'SentenceTranslation', 'Source', 'URL'].includes(source) ? '' : source;
  }
  function plainText(value) {
    return String(value || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot|apos|nbsp|#39|#96|#36);/g, (_, key) =>
        ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#96': '`', '#36': '$' })[key]).trim();
  }
  function validId(id) { return Number.isSafeInteger(id) && id > 0; }
  async function findNotes(value, settings = {}) {
    const word = checkedWord(value);
    const model = settings.ankiModel || 'Lapis';
    const field = target(settings, 'Expression');
    if (!field) throw new Error('Map the Expression field to check Anki duplicates');
    // Field searches see raw HTML. Match optional formatting around the exact word,
    // escaping both the Anki search syntax and the inner regular expression.
    const literal = text => text.replace(/[\\"*_]/g, '\\$&');
    const escapePattern = text => text.replace(/[\\".*+?^${}()|[\]]/g, ch => '\\x{' + ch.charCodeAt(0).toString(16) + '}');
    const terms = [...new Set([word, html(word)])].map(escapePattern);
    const query = `"note:${literal(model)}" "${literal(field)}:re:^(?:<[^>]+>)*(?:${terms.join('|')})(?:<[^>]+>)*$"`;
    const ids = await request('findNotes', { query }, settings);
    if (!Array.isArray(ids) || !ids.every(validId)) throw new Error('AnkiConnect: Invalid note ids');
    if (!ids.length) return [];
    const notes = ids.slice(0, 50);
    const info = await request('notesInfo', { notes }, settings);
    if (!Array.isArray(info)) throw new Error('AnkiConnect: Invalid notes information');
    return info.filter(note => notes.includes(note?.noteId) && note.modelName === model &&
      plainText(note.fields?.[field]?.value).toLowerCase() === word.toLowerCase()).map(note => ({
        noteId: note.noteId, word: plainText(note.fields[field].value),
        sentence: plainText(note.fields[target(settings, 'Sentence')]?.value).slice(0, 512)
      }));
  }
  async function readNote(id, settings) {
    if (!validId(id)) throw new Error('Invalid note id');
    const info = await request('notesInfo', { notes: [id] }, settings);
    const note = info?.[0];
    if (note?.noteId !== id || !note.fields || !Array.isArray(note.tags)) throw new Error('AnkiConnect: Note not found');
    const fields = Object.create(null);
    for (const [key, field] of Object.entries(note.fields)) {
      if (typeof field?.value !== 'string') throw new Error('AnkiConnect: Invalid note fields');
      fields[key] = field.value;
    }
    return { fields, tags: note.tags, modelName: note.modelName, profile: note.profile };
  }
  async function exportNote(message, entry = {}, settings = {}) {
    entry = entry || {};
    const word = checkedWord(message.word);
    const sentence = String(message.sentence || '');
    const translation = String(message.translation || '');
    const sentenceTranslation = html(message.sentenceTranslation).replace(/\[([^\]]+)\]/g, '<b>$1</b>');
    const context = (translation ? '<b>' + html(translation) + '</b>' : '') + (translation && sentenceTranslation ? '<br>' : '') + sentenceTranslation;
    let misc = context;
    if (Array.isArray(entry.forms) && entry.forms.length) misc += (misc ? '<br>' : '') + 'Forms: ' + entry.forms.map(html).join(', ');
    if (message.source) misc += '<div>' + html(message.source) + '</div>';
    const url = html(message.url);
    const link = /^https?:\/\/[^\s]+$/i.test(message.url) ? '<a href="' + url + '">' + url + '</a>' : url;
    if (link) misc += '<div>' + link + '</div>';
    let glossary = context ? '<div>' + context + '</div>' : '';
    if (Array.isArray(entry.senses)) {
      const senses = entry.senses.filter(function(sense) { return Array.isArray(sense.translations) && sense.translations.length; });
      if (senses.length) glossary += '<ol>' + senses.map(function(sense) { return '<li>' + (sense.pos ? '<i>' + html(sense.pos) + '</i> ' : '') + sense.translations.map(html).join(', ') + '</li>'; }).join('') + '</ol>';
    }
    if (Array.isArray(entry.glosses) && entry.glosses.length) glossary += '<ol>' + entry.glosses.map(function(gloss) { return '<li>' + html(gloss) + '</li>'; }).join('') + '</ol>';
    const tags = ['subplayer', entry.level, entry.pos].concat(Array.isArray(entry.labels) ? entry.labels : [], Array.isArray(message.tags) ? message.tags : [])
      .filter(function(tag) { return typeof tag === 'string' && tag.trim(); }).map(function(tag) { return tag.trim().replace(/\s+/g, '_'); });
    const values = {
      Expression: html(word), ExpressionFurigana: html(word), ExpressionReading: html(entry.ipa),
      MainDefinition: '<div>' + html(message.definition) + '</div>', Glossary: glossary,
      Sentence: markedSentence(sentence, word), Frequency: entry.level ? 'CEFR ' + html(entry.level) : '', MiscInfo: misc,
      Translation: html(translation), SentenceTranslation: sentenceTranslation, Source: html(message.source), URL: link
    };
    const extras = new Map();
    if (message.customFields !== undefined) {
      if (!Array.isArray(message.customFields) || message.customFields.length > 20) throw new Error('Invalid custom Anki fields');
      const allowed = new Set(Array.isArray(settings.ankiCustomFields) ? settings.ankiCustomFields : []);
      const used = new Set([...Object.keys(values), 'ExpressionAudio', 'SentenceAudio', 'Picture'].map(source => target(settings, source)));
      for (const item of message.customFields) {
        const { field, value } = item || {};
        if (typeof field !== 'string' || !field.trim() || field.length > 256 ||
            typeof value !== 'string' || value.length > 8192 || !allowed.has(field) || used.has(field)) {
          throw new Error('Invalid custom Anki field; check the field mapping in settings');
        }
        used.add(field);
        if (value.trim()) extras.set(field, html(value).replace(/\r\n?|\n/g, '<br>'));
      }
    }
    const modelName = settings.ankiModel || 'Lapis';
    const fields = Object.create(null);
    const note = { deckName: settings.ankiDeck || 'Mining', modelName, tags: [...new Set(tags)], fields };
    const stem = word.replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) + '_' + root.crypto.randomUUID();
    const pronunciation = media(entry.audio, 'pronunciation', 700 * 1024);
    const videoAudio = media(message.videoAudio, 'videoAudio', 650 * 1024);
    const picture = media(message.picture, 'picture', 700 * 1024);
    let noteId = message.updateNoteId;
    let before;
    if (noteId !== undefined) {
      if (noteId === 'last') noteId = await lastId();
      try { before = await readNote(noteId, settings); }
      catch (error) { error.updateNoteId = noteId; throw error; }
      if (before.modelName !== modelName) throw new Error('Anki note type does not match the configured model');
      note.tags = [...new Set([...before.tags, ...tags])];
    }
    for (const [source, value] of Object.entries(values)) {
      const field = target(settings, source);
      if (!field) continue;
      if (before) {
        if (!['Sentence', 'MiscInfo', 'Translation', 'SentenceTranslation', 'Source', 'URL'].includes(source)) continue;
        if (!value || !(field in before.fields) || field === target(settings, 'Expression')) continue;
        if (before.fields[field] === value || before.fields[field].endsWith('<br>' + value)) continue;
      }
      const previous = fields[field] ?? before?.fields[field] ?? '';
      fields[field] = previous && value ? previous + '<br>' + value : previous || value;
    }
    for (const [field, value] of extras) {
      if (before && !Object.hasOwn(before.fields, field)) throw new Error('Custom Anki field not found: ' + field);
      const previous = before?.fields[field];
      if (previous === value || previous?.endsWith('<br>' + value)) continue;
      fields[field] = previous ? previous + '<br>' + value : value;
    }
    if (!before) {
      if (!Object.keys(fields).length) throw new Error('Configure Anki field mapping before export');
      // Check the actual fields without transferring attachments twice.
      const checks = await request('canAddNotesWithErrorDetail', { notes: [note] }, settings);
      if (!Array.isArray(checks) || checks.length !== 1 || typeof checks[0]?.canAdd !== 'boolean') {
        throw new Error('AnkiConnect: Invalid duplicate check response');
      }
      if (!checks[0].canAdd) throw new Error('AnkiConnect: ' + (checks[0].error || 'Cannot add note; check for duplicates'));
    }
    const audio = [], pictures = [];
    function attach(list, source, filename, payload) {
      const field = target(settings, source);
      if (!field) return;
      if (before) {
        if (!(field in before.fields) || field === target(settings, 'Expression')) return;
        if (source === 'ExpressionAudio' && before.fields[field].includes('[sound:')) return;
        // AnkiConnect appends media markup to the supplied text. Preserve the old references too.
        fields[field] ??= before.fields[field];
      }
      list.push({ ...payload, filename, fields: [field] });
    }
    const mp3 = 'enghelper_' + stem + '.mp3';
    if (pronunciation) attach(audio, 'ExpressionAudio', mp3, { data: pronunciation });
    else if (typeof entry.audioUrl === 'string' && entry.audioUrl.length <= 8192 && /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[^\s?#]+\.mp3$/i.test(entry.audioUrl)) {
      attach(audio, 'ExpressionAudio', mp3, { url: entry.audioUrl });
    }
    const hasPronunciation = audio.length > 0;
    if (videoAudio) attach(audio, 'SentenceAudio', 'subplayer_' + stem + '.webm', { data: videoAudio });
    if (picture) attach(pictures, 'Picture', 'subplayer_' + stem + '.jpg', { data: picture });
    if (audio.length) note.audio = audio;
    if (pictures.length) note.picture = pictures;
    if (before) {
      if (!Object.keys(fields).length) throw new Error('No new context or media to append; check your Anki field mapping');
      const patch = { id: noteId, fields, tags: note.tags, audio: note.audio, picture: note.picture };
      await request('updateNote', { note: patch }, settings);
    } else {
      noteId = await request('addNote', { note }, settings);
      if (!validId(noteId)) throw new Error('AnkiConnect: Invalid note id');
    }
    const expected = Object.assign(Object.create(null), before?.fields, fields);
    for (const { fields: [field], filename } of audio) expected[field] = (expected[field] || '') + '[sound:' + filename + ']';
    for (const { fields: [field], filename } of pictures) expected[field] = (expected[field] || '') + '<img src="' + filename + '">';
    const previousId = await lastId().catch(() => null);
    const undoToken = root.crypto.randomUUID();
    lastExport = { noteId, modelName, before, previousId, expected, tags: note.tags, undoToken, expires: Date.now() + 15000 };
    const result = { word, exported: true, updated: !!before, noteId, undoToken };
    if (!before && !hasPronunciation && target(settings, 'ExpressionAudio')) result.warning = 'Dictionary pronunciation unavailable; card exported without ExpressionAudio';
    await rememberId(noteId, result);
    return result;
  }
  let lastNoteId, lastExport;
  async function rememberId(id, result) {
    lastNoteId = id;
    try { await root.browser.storage.local.set({ subplayerLastNoteId: id }); }
    catch { result.warning = [result.warning, 'Could not save the last note ID for future sessions'].filter(Boolean).join('; '); }
  }
  async function lastId() {
    if (lastNoteId === undefined) lastNoteId = (await root.browser.storage.local.get('subplayerLastNoteId')).subplayerLastNoteId;
    if (!validId(lastNoteId)) throw new Error('No previous Subplayer export to edit');
    return lastNoteId;
  }
  async function undo(token, settings = {}) {
    const record = lastExport;
    if (!record || token !== record.undoToken || Date.now() >= record.expires) throw new Error('Anki undo expired or superseded');
    const { noteId, before, expected, tags } = record;
    const current = await readNote(noteId, settings);
    const tagKey = list => [...new Set(list.map(tag => tag.toLowerCase()))].sort().join(' ');
    if (record !== lastExport || Date.now() >= record.expires || current.modelName !== record.modelName ||
        (before && before.profile !== current.profile) || tagKey(current.tags) !== tagKey(tags) ||
        Object.keys({ ...current.fields, ...expected }).some(key => (current.fields[key] ?? '') !== (expected[key] ?? ''))) {
      throw new Error('Anki note changed or undo expired; nothing was undone');
    }
    lastExport = undefined;
    if (before) await request('updateNote', { note: { id: noteId, fields: before.fields, tags: before.tags } }, settings);
    else await request('deleteNotes', { notes: [noteId] }, settings);
    const result = { noteId, undone: true };
    await rememberId(record.previousId, result);
    return result;
  }
  async function editLast(settings = {}) {
    const noteId = await lastId();
    await request('guiEditNote', { note: noteId }, settings);
    return { noteId: noteId, opened: true };
  }
  async function status(settings = {}) {
    const version = await request('version', {}, settings);
    if (!Number.isInteger(version) || version < 6) throw new Error('AnkiConnect version 6 or newer is required');
    return { available: true, version: version };
  }

  root.SubplayerAnki = { exportNote, findNotes, undo, editLast, status };
})(typeof globalThis !== 'undefined' ? globalThis : this);
