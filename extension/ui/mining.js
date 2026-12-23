'use strict';

globalThis.SubplayerMiningStyles = `
  .anki-status{font-size:14px;color:var(--accent);white-space:nowrap}
  .anki-status:empty{display:none}
  .anki-targets{min-width:0;border:1px solid #55555e;border-radius:5px;max-height:140px;overflow:auto}
  .anki-targets legend{font-size:13px}.anki-targets label{padding:4px;cursor:pointer}
  .anki-notice{position:fixed;top:16px;right:16px;max-width:calc(100vw - 32px);background:#252529;color:white;
    border-radius:6px;border:1px solid #505058;box-shadow:0 3px 20px #0008;pointer-events:auto;display:flex;align-items:center;gap:12px;padding:8px 12px;overflow-wrap:anywhere}
  .anki-notice button{color:var(--accent)}
`;

globalThis.SubplayerMining = function({ session, button, send, layoutDialog, openPanel, screenshot, captureFrame, sourceContext }) {
  function sourceTags() {
    if (session.ankiAutoTags === false) return [];
    const tags = [];
    const add = (category, value) => {
      const name = String(value || '').normalize('NFC').replace(/[^\p{L}\p{N}-]+/gu, '_').replace(/^_+|_+$/g, '');
      if (name) tags.push(`${category}::${Array.from(name).slice(0, 28).join('')}`);
    };
    const meta = key => document.querySelector(`meta[property="${key}"]`)?.content;
    const title = (meta('og:title') || document.title).replace(/\s*[-–|]\s*YouTube\s*$/i, '');
    if (/(^|\.)youtube\.com$|^youtu\.be$/i.test(location.hostname)) {
      const channel = document.querySelector('ytd-watch-metadata #channel-name a, #owner #channel-name a, ytd-video-owner-renderer a.yt-simple-endpoint');
      add('Channel', channel?.textContent || document.querySelector('[itemprop="author"] [itemprop="name"],meta[name="author"]')?.content);
      add('Video', title);
    } else {
      const season = /(?:\bS(?:eason)?[ ._-]*|сезон\s*)(\d{1,3})(?:E\d+|\b)|\b(\d{1,3})\s*сезон/iu.exec(title);
      const series = meta('video:series') || (season ? title.slice(0, season.index) : '');
      if (series && !/^https?:/i.test(series)) add('Series', series);
      else add('Title', title);
      if (season) add('Season', season[1] || season[2]);
    }
    return tags;
  }

  let notice;
  function notify(state, result = {}, refresh) {
    notice?.remove();
    const box = document.createElement('div'); notice = box;
    box.className = 'anki-notice'; box.setAttribute('role', 'status');
    box.textContent = result.queued ? 'Anki offline · queued locally' : result.updated ? 'Anki note updated' : 'Exported to Anki';
    const id = result.queued ? result.id : result.undoToken;
    if (id) {
      const undo = button('Undo'); box.append(undo);
      undo.addEventListener('click', async event => {
        event.stopPropagation(); undo.disabled = true;
        try {
          const response = await send({ action: result.queued ? 'removeQueued' : 'undoExport', id });
          box.textContent = response?.ok ? 'Export undone' : response?.error || 'Undo failed';
          if (response?.ok) refresh?.();
        } catch (error) { box.textContent = error.message; }
      });
    }
    state.tools.after(box);
    setTimeout(() => { box.remove(); if (notice === box) notice = null; }, 12000);
  }

  function bindMining({ state, menu, context, anki, message, getLookup }) {
    const mode = session.ankiMode || 'dialog';
    if (mode === 'none') { anki.remove(); return; }
    const titles = { last: 'Update last Subplayer note', select: 'Select matching notes to update', export: 'Export directly' };
    anki.title = (titles[mode] || 'Open export form') + (session.shortcuts.quickExport ? ' · Quick export: ' + session.shortcuts.quickExport : '');
    const status = document.createElement('div'); status.className = 'anki-status'; status.setAttribute('role', 'status');
    anki.before(status);
    const current = () => !state.disposed && state.dialog === menu;
    let found = false;
    async function check() {
      const response = await send({ action: 'checkAnki', word: context.word }).catch(error => ({ error: error.message }));
      if (!current()) return [];
      const notes = Array.isArray(response?.result?.notes) ? response.result.notes : [];
      found = notes.length > 0;
      status.title = response?.error || '';
      status.textContent = found ? `In Anki · ${notes.length}` : '';
      anki.textContent = found ? 'Update' : '+ Anki';
      anki.title = (found ? titles.select : titles[mode] || 'Open export form') + (session.shortcuts.quickExport ? ' · Quick export: ' + session.shortcuts.quickExport : '');
      layoutDialog(state, menu);
      return notes || [];
    }
    let matches = check();
    function refresh() { if (current()) matches = check(); }
    async function mine(action) {
      if (anki.disabled || !current()) return;
      anki.disabled = true;
      try {
        const tags = sourceTags();
        if (action === 'export' || action === 'last') {
          message.textContent = 'Exporting…';
          const response = await getLookup();
          if (!current()) return;
          const result = response?.ok && response.result || menu.lookupResult || {};
          const data = { action: 'export', word: context.word, sentence: state.audioClip.sentence || context.sentence,
            translation: result.translation || '', definition: result.definition || '', sentenceTranslation: result.sentenceTranslation || '',
            ...sourceContext(context.time), tags };
          if (action === 'last') data.updateNoteId = 'last';
          const picture = screenshot(captureFrame(state), data.sentence, context.highlight);
          if (picture) data.picture = picture;
          const exported = await send(data);
          if (!exported?.ok) throw new Error(exported?.error || 'Export failed');
          if (!state.disposed) notify(state, exported.result, refresh);
          if (current()) { message.textContent = ''; if (!exported.result?.queued) refresh(); }
        } else {
          const targets = action === 'select' ? await matches : [];
          if (action === 'select' && !targets.length) {
            message.textContent = status.title || 'No matching Anki notes to update';
            refresh(); return;
          }
          if (!current()) return;
          openPanel(state, context, menu.lookupResult || {}, getLookup(), { targets, notify, tags });
        }
      } catch (error) { if (current()) message.textContent = String(error.message || error).slice(0, 1000); }
      finally { anki.disabled = false; }
    }
    anki.addEventListener('click', () => mine(found ? 'select' : mode));
    menu.addEventListener('keydown', event => {
      if (!session.shortcuts.quickExport || SubplayerPreferences.shortcut(event) !== session.shortcuts.quickExport) return;
      event.preventDefault();
      if (!event.repeat) mine('export');
    });
  }
  return { bindMining };
};
