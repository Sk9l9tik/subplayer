(function(root) {
  'use strict';

  function html(value) {
    return String(value || '').replace(/[&<>"'`$]/g, function(character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;', '$': '&#36;' }[character];
    });
  }
  async function request(action, params, settings) {
    const controller = new root.AbortController();
    const timeout = root.setTimeout(function() { controller.abort(); }, 20000);
    try {
      const payload = { action: action, version: 6, params: params };
      if (settings.ankiKey) payload.key = settings.ankiKey;
      const response = await root.fetch('http://127.0.0.1:8765', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: controller.signal,
        credentials: 'omit', redirect: 'error'
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (!data || !Object.prototype.hasOwnProperty.call(data, 'result') || !Object.prototype.hasOwnProperty.call(data, 'error')) throw new Error('Invalid response');
      if (data.error !== null) throw new Error(String(data.error));
      return data.result;
    } catch (error) {
      throw new Error('AnkiConnect: ' + (controller.signal.aborted ? 'Request timed out' : error.message));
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
  async function exportNote(message, entry = {}, settings = {}) {
    entry = entry || {};
    const word = String(message.word || '').trim();
    if (!word || word.length > 256) throw new Error('A word of at most 256 characters is required');
    const sentence = String(message.sentence || '');
    const translation = String(message.translation || '');
    const sentenceTranslation = html(message.sentenceTranslation).replace(/\[([^\]]+)\]/g, '<b>$1</b>');
    const context = (translation ? '<b>' + html(translation) + '</b>' : '') + (translation && sentenceTranslation ? '<br>' : '') + sentenceTranslation;
    let misc = context;
    if (Array.isArray(entry.forms) && entry.forms.length) misc += (misc ? '<br>' : '') + 'Forms: ' + entry.forms.map(html).join(', ');
    if (message.source) misc += '<div>' + html(message.source) + '</div>';
    if (message.url) {
      const url = html(message.url);
      const link = /^https?:\/\/[^\s]+$/i.test(message.url) ? '<a href="' + url + '">' + url + '</a>' : url;
      misc += '<div>' + link + '</div>';
    }
    let glossary = context ? '<div>' + context + '</div>' : '';
    if (Array.isArray(entry.senses)) {
      const senses = entry.senses.filter(function(sense) { return Array.isArray(sense.translations) && sense.translations.length; });
      if (senses.length) glossary += '<ol>' + senses.map(function(sense) { return '<li>' + (sense.pos ? '<i>' + html(sense.pos) + '</i> ' : '') + sense.translations.map(html).join(', ') + '</li>'; }).join('') + '</ol>';
    }
    if (Array.isArray(entry.glosses) && entry.glosses.length) glossary += '<ol>' + entry.glosses.map(function(gloss) { return '<li>' + html(gloss) + '</li>'; }).join('') + '</ol>';
    const tags = ['subplayer', entry.level, entry.pos].concat(Array.isArray(entry.labels) ? entry.labels : [], Array.isArray(message.tags) ? message.tags : [])
      .filter(function(tag) { return typeof tag === 'string' && tag.trim(); }).map(function(tag) { return tag.trim().replace(/\s+/g, '_'); });
    const note = {
      deckName: settings.ankiDeck || 'Mining', modelName: settings.ankiModel || 'Lapis', tags: Array.from(new Set(tags)),
      fields: {
        Expression: html(word), ExpressionFurigana: html(word), ExpressionReading: html(entry.ipa),
        MainDefinition: '<div>' + html(message.definition) + '</div>', Glossary: glossary,
        Sentence: markedSentence(sentence, word), Frequency: entry.level ? 'CEFR ' + html(entry.level) : '', MiscInfo: misc
      }
    };
    const stem = word.replace(/[^a-z0-9_-]/gi, '_').slice(0, 80) + '_' + root.crypto.randomUUID();
    const pronunciation = media(entry.audio, 'pronunciation', 700 * 1024);
    const videoAudio = media(message.videoAudio, 'videoAudio', 650 * 1024);
    const picture = media(message.picture, 'picture', 700 * 1024);
    // Check the actual fields without transferring attachments twice.
    const checks = await request('canAddNotesWithErrorDetail', { notes: [note] }, settings);
    if (!Array.isArray(checks) || checks.length !== 1 || typeof checks[0]?.canAdd !== 'boolean') {
      throw new Error('AnkiConnect: Invalid duplicate check response');
    }
    if (!checks[0].canAdd) throw new Error('AnkiConnect: ' + (checks[0].error || 'Cannot add note; check for duplicates'));
    const audio = [];
    if (pronunciation) audio.push({ data: pronunciation, filename: 'enghelper_' + stem + '.mp3', fields: ['ExpressionAudio'] });
    else if (typeof entry.audioUrl === 'string' && entry.audioUrl.length <= 8192 && /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[^\s?#]+\.mp3$/i.test(entry.audioUrl)) {
      audio.push({ url: entry.audioUrl, filename: 'enghelper_' + stem + '.mp3', fields: ['ExpressionAudio'] });
    }
    const hasPronunciation = audio.length > 0;
    if (videoAudio) audio.push({ data: videoAudio, filename: 'subplayer_' + stem + '.webm', fields: ['SentenceAudio'] });
    if (audio.length) note.audio = audio;
    if (picture) note.picture = [{ data: picture, filename: 'subplayer_' + stem + '.jpg', fields: ['Picture'] }];
    const noteId = await request('addNote', { note: note }, settings);
    if (!Number.isSafeInteger(noteId) || noteId <= 0) throw new Error('AnkiConnect: Invalid note id');
    const result = { word: word, exported: true, noteId: noteId };
    if (!hasPronunciation) result.warning = 'Dictionary pronunciation unavailable; card exported without ExpressionAudio';
    lastNoteId = noteId;
    try {
      await root.browser.storage.local.set({ subplayerLastNoteId: noteId });
    } catch {
      result.warning = [result.warning, 'Could not save the last note ID for future sessions'].filter(Boolean).join('; ');
    }
    return result;
  }
  let lastNoteId;
  async function editLast(settings = {}) {
    const noteId = lastNoteId || (await root.browser.storage.local.get('subplayerLastNoteId')).subplayerLastNoteId;
    if (!Number.isSafeInteger(noteId) || noteId <= 0) throw new Error('No previous Subplayer export to edit');
    await request('guiEditNote', { note: noteId }, settings);
    return { noteId: noteId, opened: true };
  }
  async function status(settings = {}) {
    const version = await request('version', {}, settings);
    if (!Number.isInteger(version) || version < 6) throw new Error('AnkiConnect version 6 or newer is required');
    return { available: true, version: version };
  }

  root.SubplayerAnki = { exportNote: exportNote, editLast: editLast, status: status };
})(typeof globalThis !== 'undefined' ? globalThis : this);
