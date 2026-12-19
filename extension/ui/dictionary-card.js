'use strict';

globalThis.SubplayerDictionaryCard = function({ MAX_TEXT, states, activate, audioClip, closeDialog, button, mountDialog, send, layoutDialog, requestRetranslate, liveTranslation, openPanel, captureFrame, screenshot, sourceContext, sectionTitle }) {
  function renderComponents(container, title, parts) {
    const caption = document.createElement('div'); caption.className = 'components-title'; caption.textContent = title;
    const list = document.createElement('div'); list.className = 'components-list';
    for (const part of parts) {
      const card = document.createElement('div'); card.className = 'component';
      const name = document.createElement('span'); name.className = 'component-part'; name.textContent = String(part.part).slice(0, MAX_TEXT);
      const meaning = document.createElement('span'); meaning.className = 'component-meaning'; meaning.textContent = String(part.meaning).slice(0, MAX_TEXT);
      card.append(name, meaning); list.append(card);
    }
    container.replaceChildren(caption, list);
  }

  function showWord(state, word, sentence, phrase, anchor, highlight = word, selectedWords = [], phrasal = false) {
    if (!word || Array.from(states).some(other => other.dialog?.classList.contains('panel'))) return;
    state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected'));
    selectedWords.forEach(node => node.classList.add('selected'));
    activate(state);
    if (!state.dialog) state.resumeAfterDialog = !state.video.paused;
    if (state.audioClip) state.audioClip.dispose();
    state.audioClip = audioClip(state, highlight, sentence, Number(selectedWords[0]?.dataset.offset ?? -1));
    state.video.pause();
    states.forEach(other => { if (other !== state) closeDialog(other); });
    const generation = ++state.lookupGeneration;
    const tidy = text => text.replace(/[ \t]*\r?\n\s*/g, (gap, index) =>
      /[.!?…]$/.test(text.slice(0, index)) || /^[-–—]/.test(text.slice(index + gap.length)) ? '\n' : ' ');
    let offset = tidy(sentence.slice(0, Number(selectedWords[0]?.dataset.offset || 0))).length;
    highlight = tidy(highlight);
    let contextSentence = tidy(String(sentence));
    if (contextSentence.length > 240 && state.audioClip.sentence) {
      const bounded = tidy(state.audioClip.sentence);
      const start = contextSentence.indexOf(bounded);
      offset = Math.max(0, offset - Math.max(0, start));
      contextSentence = bounded;
    }
    const context = Object.freeze({ word: String(word).slice(0, MAX_TEXT), sentence: contextSentence.slice(0, MAX_TEXT), highlight, phrase: !!phrase, time: state.video.currentTime });
    const menu = document.createElement('section'); menu.className = 'menu'; menu.setAttribute('aria-label', 'Dictionary');
    const title = document.createElement('h2'); title.textContent = 'Dictionary';
    const hero = document.createElement('div'); hero.className = 'hero';
    const term = document.createElement('span'); term.className = 'term'; term.textContent = context.word;
    const anki = button('+ Anki'), close = button('×'); anki.classList.add('anki'); close.classList.add('close'); close.setAttribute('aria-label', 'Close');
    anki.title = 'Open export form · Quick export: Ctrl+Shift+Enter';
    hero.append(term, anki, close);
    const badges = document.createElement('div'); badges.className = 'badges';
    const definition = document.createElement('div'); definition.className = 'definition';
    const example = document.createElement('div'); example.className = 'example';
    const synonyms = document.createElement('div'); synonyms.className = 'synonyms';
    const components = document.createElement('div'); components.className = 'components';
    const translation = document.createElement('div'); translation.className = 'translation';
    const contextLine = document.createElement('div'); contextLine.className = 'context';
    const at = context.sentence.toLowerCase().indexOf(highlight.toLowerCase(), offset);
    if (at >= 0) {
      const mark = document.createElement('mark'); mark.textContent = context.sentence.slice(at, at + highlight.length);
      contextLine.append(document.createTextNode(context.sentence.slice(0, at)), mark, document.createTextNode(context.sentence.slice(at + highlight.length)));
    } else contextLine.textContent = context.sentence;
    const sentenceTranslation = document.createElement('div'); sentenceTranslation.className = 'sentence-translation';
    const retry = button('↻'); retry.title = 'Translate again'; retry.setAttribute('aria-label', retry.title); retry.disabled = true;
    const translationRow = document.createElement('div'); translationRow.className = 'sentence-translation-row'; translationRow.append(sentenceTranslation, retry);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status'); message.textContent = 'Looking up…';
    const translationTitle = sectionTitle('Translations');
    menu.append(title, hero, badges, definition, example, synonyms, components, translationTitle, translation, sectionTitle('Context'), contextLine, translationRow, message);
    state.dialogReturn = anchor || state.shadow.activeElement || document.activeElement;
    mountDialog(state, menu);
    close.addEventListener('click', () => closeDialog(state));
    const preview = send({ action: 'lookupPreview', word: context.word, sentence: context.sentence });
    let lookup = send({ action: 'lookup', word: context.word, sentence: context.sentence, ...(highlight !== context.word ? { surface: highlight } : {}) });
    let lookupComplete = false;
    const previousTranslations = [];
    let analysisRequest;
    function requestAnalysis(result) {
      if (!phrasal || !result.phraseModelReady || !['all', 'phrases'].includes(result.componentMode)) return;
      analysisRequest ??= send({ action: 'explainPhrase', word: context.word, surface: highlight, sentence: context.sentence }).catch(() => null);
      return analysisRequest;
    }
    async function explainPhrase(result) {
      const request = requestAnalysis(result);
      if (!request) return;
      const [verb, particle] = context.word.split(' ');
      const title = components.querySelector('.components-title');
      title.textContent = 'Phrasal verb · Analyzing…';
      const response = await request;
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      const analysis = response?.result;
      if (!response?.ok) {
        title.textContent = 'Phrasal verb · Model unavailable';
      } else if (analysis?.verbMeaning && analysis.particleRole && analysis.phraseMeaning) {
        renderComponents(components, 'Components · Phrasal verb · Model', [
          { part: verb, meaning: analysis.verbMeaning },
          { part: particle, meaning: analysis.particleRole },
          { part: context.word, meaning: analysis.phraseMeaning }
        ]);
        const notes = document.createElement('div'); notes.className = 'phrase-notes';
        const contrast = document.createElement('p'); contrast.textContent = analysis.contrast;
        const details = document.createElement('details');
        const summary = document.createElement('summary'); summary.textContent = 'Примеры и конструкции'; details.append(summary);
        for (const text of [analysis.verbExample, analysis.phraseExample, analysis.patterns]) {
          const paragraph = document.createElement('p'); paragraph.textContent = text; details.append(paragraph);
        }
        details.addEventListener('toggle', () => { if (state.dialog === menu) layoutDialog(state, menu); });
        notes.append(contrast, details); components.append(notes);
      } else title.textContent = 'Phrasal verb';
      layoutDialog(state, menu);
    }
    function showSentence(result) {
      sentenceTranslation.textContent = tidy(String(result.sentenceTranslation || '').slice(0, MAX_TEXT));
      const aligned = String(result.alignedSentence || result.translation || '').slice(0, MAX_TEXT);
      const escaped = aligned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = aligned && new RegExp('(^|[^\\p{L}\\p{N}])(' + escaped + ')(?=$|[^\\p{L}\\p{N}])', 'iu').exec(sentenceTranslation.textContent);
      if (match) {
        const text = sentenceTranslation.textContent, at = match.index + match[1].length;
        const mark = document.createElement('mark'); mark.textContent = text.slice(at, at + match[2].length);
        sentenceTranslation.replaceChildren(document.createTextNode(text.slice(0, at)), mark, document.createTextNode(text.slice(at + match[2].length)));
      }
    }
    retry.addEventListener('click', () => {
      if (retry.disabled) return;
      if (sentenceTranslation.textContent) previousTranslations.push(sentenceTranslation.textContent);
      if (previousTranslations.length > 3) previousTranslations.shift();
      retry.disabled = true;
      let streamSeconds = 0;
      message.textContent = 'Translating…';
      const timer = setInterval(() => {
        streamSeconds++;
        if (!sentenceTranslation.textContent) message.textContent = `Translating… ${streamSeconds} s`;
      }, 1000);
      const payload = { action: 'retranslate', word: context.word, sentence: context.sentence, previousTranslations: [...previousTranslations] };
      lookup = requestRetranslate(payload, partial => {
        if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
        const live = liveTranslation(partial && partial.content);
        if (live && live.sentenceTranslation) {
          sentenceTranslation.textContent = live.sentenceTranslation.slice(0, MAX_TEXT);
          layoutDialog(state, menu);
        }
      }).then(response => {
        if (!response?.ok || !response.result) return response;
        const result = { ...menu.lookupResult, sentenceTranslation: response.result.sentenceTranslation, alignedSentence: response.result.alignedSentence };
        menu.lookupResult = Object.freeze(result);
        return { ok: true, result };
      });
      lookup.then(response => {
        if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
        if (response?.ok && response.result) { showSentence(response.result); message.textContent = ''; }
        else message.textContent = response?.error || 'Retranslation failed';
        layoutDialog(state, menu);
      }).catch(error => {
        if (!state.disposed && state.dialog === menu) message.textContent = String(error.message || error).slice(0, MAX_TEXT);
      }).finally(() => { clearInterval(timer); retry.disabled = false; });
    });
    preview.then(response => {
      if (lookupComplete || state.disposed || state.dialog !== menu || state.lookupGeneration !== generation || !response?.ok || !response.result) return;
      const local = response.result;
      requestAnalysis(local);
      menu.lookupResult = Object.freeze({ ...local });
      definition.textContent = String(local.definition || '').slice(0, MAX_TEXT);
      example.textContent = String(local.example || '').slice(0, MAX_TEXT);
      const localTranslations = [local.translation, ...(Array.isArray(local.senses) ? local.senses.flatMap(sense => sense.translations || []) : [])].filter(Boolean);
      translation.textContent = [...new Set(localTranslations.map(value => String(value).slice(0, MAX_TEXT)))].join('\n');
      layoutDialog(state, menu);
    }).catch(() => { });
    let exporting = false;
    menu.addEventListener('keydown', async event => {
      if (event.key !== 'Enter' || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat || exporting || anki.disabled) return;
      exporting = true; anki.disabled = true; message.textContent = 'Exporting…';
      try {
        const response = await lookup;
        if (state.disposed || state.dialog !== menu) return;
        const result = response?.ok && response.result || menu.lookupResult || {};
        const data = { action: 'export', word: context.word, sentence: state.audioClip.sentence || context.sentence,
          translation: result.translation || '', definition: result.definition || '', sentenceTranslation: result.sentenceTranslation || '',
          ...sourceContext(context.time), tags: [] };
        const picture = screenshot(captureFrame(state), data.sentence, context.highlight);
        if (picture) data.picture = picture;
        const exported = await send(data);
        if (state.dialog === menu) message.textContent = exported?.ok ? 'Exported' : exported?.error || 'Export failed';
      } catch (error) { if (state.dialog === menu) message.textContent = String(error.message || error).slice(0, MAX_TEXT); }
      finally { exporting = false; anki.disabled = false; }
    });
    anki.addEventListener('click', async () => {
      anki.disabled = true; anki.textContent = 'Loading subtitles…';
      if (!state.imported) await state.captionSource.whenCuesReady();
      if (state.disposed || state.dialog !== menu) return;
      state.audioClip.dispose();
      state.audioClip = audioClip(state, highlight, sentence, Number(selectedWords[0]?.dataset.offset ?? -1));
      openPanel(state, context, menu.lookupResult || {}, lookup);
    });
    lookup.then(response => {
      lookupComplete = true;
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      const result = response && response.ok && response.result && typeof response.result === 'object' ? response.result : null;
      if (!result) { message.textContent = response && response.error || 'Lookup failed; use + Anki to edit manually'; layoutDialog(state, menu); return; }
      menu.lookupResult = Object.freeze({ ...result }); badges.replaceChildren();
      definition.replaceChildren(); example.replaceChildren(); synonyms.replaceChildren(); components.replaceChildren(); translation.replaceChildren();
      for (const [kind, value] of [['level', result.level], ['ipa', result.ipa], ['pos', result.pos], ['inflection', result.inflection], ...(Array.isArray(result.labels) ? result.labels.map(label => ['label', label]) : [])]) {
        if (!value) continue;
        const badge = document.createElement('span'); badge.className = kind === 'ipa' ? 'ipa' : 'badge ' + kind;
        const text = String(value).slice(0, MAX_TEXT);
        badge.textContent = ['pos', 'inflection', 'label'].includes(kind) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
        if (kind === 'level') badge.dataset.level = text.charAt(0).toUpperCase();
        badges.append(badge);
      }
      definition.textContent = String(result.definition || result.glosses?.[0] || '').slice(0, MAX_TEXT);
      for (const [field, node] of [['definition', badges], ['translation', translationTitle]]) {
        const source = result.modelFields?.includes(field) ? 'Model' : field === 'translation' && result.translationSource;
        if (!source) continue;
        const label = document.createElement('span');
        label.className = 'badge'; label.textContent = field === 'definition' ? 'Definition · ' + source : source;
        node.append(label);
      }
      example.textContent = String(result.example || '').slice(0, MAX_TEXT);
      const synonymList = Array.isArray(result.synonyms) ? result.synonyms.filter(Boolean) : [];
      if (synonymList.length) {
        const list = document.createElement('span'); list.textContent = synonymList.map(value => String(value).slice(0, MAX_TEXT)).join(', ');
        synonyms.append('Synonyms: ', list);
      }
      const mode = result.componentMode || 'all';
      if (phrasal && ['all', 'phrases'].includes(mode)) {
        renderComponents(components, 'Phrasal verb', [{ part: context.word, meaning: result.translation || definition.textContent || highlight }]);
        explainPhrase(result);
      } else if (!phrasal && ['all', 'words'].includes(mode) && Array.isArray(result.components)) {
        const parts = result.components.filter(part => part && part.part && part.meaning);
        if (parts.length) renderComponents(components, 'Components', parts);
      }
      const senses = Array.isArray(result.senses) ? result.senses.filter(sense => sense && typeof sense === 'object') : [];
      if (senses.length) {
        const hasTranslations = sense => Array.isArray(sense.translations) && sense.translations.some(Boolean);
        const ordered = senses.filter(hasTranslations).slice(0, 3);
        const primary = String(result.translation || '').slice(0, MAX_TEXT);
        if (primary && !ordered.some(sense => hasTranslations(sense) && sense.translations.includes(primary))) {
          const row = document.createElement('div'); row.className = 'sense';
          const text = document.createElement('span'); text.className = 'sense-translation'; text.textContent = primary;
          row.append(text); translation.append(row);
        }
        let previousPos = result.pos;
        for (const sense of ordered) {
          const row = document.createElement('div'); row.className = 'sense';
          const text = document.createElement('span'); text.className = 'sense-translation';
          text.textContent = sense.translations.filter(Boolean).map(value => String(value).slice(0, MAX_TEXT)).join(', ');
          row.append(text);
          if (sense.pos && sense.pos !== previousPos) {
            const pos = document.createElement('span'); pos.className = 'sense-pos'; pos.textContent = ' ' + String(sense.pos).slice(0, MAX_TEXT); row.append(pos);
          }
          previousPos = sense.pos; translation.append(row);
        }
      } else {
        const translations = Array.isArray(result.translations) ? result.translations.filter(Boolean) : [];
        const availableTranslations = [...new Set([result.translation, ...translations].filter(Boolean).map(value => String(value).slice(0, MAX_TEXT)))];
        translation.textContent = availableTranslations.join('\n');
      }
      showSentence(result);
      message.textContent = result.warning ? 'Warning: ' + String(result.warning).slice(0, MAX_TEXT) : '';
      layoutDialog(state, menu);
    }).catch(error => {
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      message.textContent = String(error.message || error).slice(0, MAX_TEXT); layoutDialog(state, menu);
    }).finally(() => { retry.disabled = !context.sentence.trim(); });
  }
  return { showWord };
};
