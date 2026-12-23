'use strict';

globalThis.SubplayerDictionaryCard = function({ MAX_TEXT, session, states, activate, audioClip, closeDialog, button, mountDialog, send, layoutDialog, requestRetranslate, liveTranslation, bindMining, sectionTitle }) {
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

  async function showWord(state, word, sentence, phrase, anchor, highlight = word, selectedWords = [], phrasal = false, expressionType = '') {
    if (!word || Array.from(states).some(other => other.dialog?.classList.contains('panel'))) return;
    state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected'));
    state.transcript.clearSelection();
    selectedWords.forEach(node => node.classList.add('selected'));
    activate(state);
    if (!state.dialog) state.resumeAfterDialog = !state.video.paused;
    state.audioClip?.dispose(); state.audioClip = null;
    state.video.pause();
    const cue = anchor?.closest('.transcript-row')?.cue;
    if (cue) state.transcript.seek(cue);
    const time = state.video.currentTime;
    states.forEach(other => { if (other !== state) closeDialog(other); });
    const generation = ++state.lookupGeneration;
    const menu = document.createElement('section'); menu.className = 'menu'; menu.setAttribute('aria-label', 'Dictionary');
    const title = document.createElement('h2'); title.textContent = expressionType ? 'Dictionary · ' + expressionType : 'Dictionary';
    const hero = document.createElement('div'); hero.className = 'hero';
    const term = document.createElement('span'); term.className = 'term'; term.textContent = String(word).slice(0, MAX_TEXT);
    const anki = button('+ Anki'), close = button('×'); anki.classList.add('anki'); close.classList.add('close'); close.setAttribute('aria-label', 'Close');
    anki.title = 'Open export form · Quick export: Ctrl+Shift+Enter';
    hero.append(term, anki, close);
    const active = () => !state.disposed && state.dialog === menu && state.lookupGeneration === generation;
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status');
    menu.append(title, hero, message);
    state.dialogReturn = anchor || state.shadow.activeElement || document.activeElement;
    mountDialog(state, menu);
    close.addEventListener('click', () => closeDialog(state));
    // Finish any pending timed-text load before lookup, analysis and export share the same clip.
    let openWhenReady = false;
    if (!state.imported) {
      anki.hidden = session.ankiMode === 'none';
      message.textContent = 'Loading subtitles…';
      const queueOpen = () => { openWhenReady = true; anki.disabled = true; anki.textContent = message.textContent; };
      anki.addEventListener('click', queueOpen);
      await state.captionSource.whenCuesReady();
      if (!active()) return;
      anki.removeEventListener('click', queueOpen);
      anki.disabled = false; anki.textContent = '+ Anki';
    }
    state.audioClip = audioClip(state, highlight, sentence, Number(selectedWords[0]?.dataset.offset ?? -1));
    const offset = state.audioClip.highlightOffset;
    highlight = highlight.replace(/\s+/g, ' ').trim();
    const context = Object.freeze({ word: term.textContent, sentence: state.audioClip.sentence.slice(0, MAX_TEXT), highlight, phrase: !!phrase, time });
    message.textContent = 'Looking up…';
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
    const back = button('↶'); back.title = 'Previous translation'; back.setAttribute('aria-label', back.title); back.hidden = back.disabled = true;
    const translationRow = document.createElement('div'); translationRow.className = 'sentence-translation-row'; translationRow.append(sentenceTranslation, retry, back);
    const translationTitle = sectionTitle('Translations');
    const data = { word: context.word, sentence: context.sentence, ...(highlight !== context.word ? { surface: highlight } : {}) };
    const contextTitle = sectionTitle('Context');
    menu.append(badges, definition, example, synonyms, components, translationTitle, translation, contextTitle, contextLine, translationRow);
    if (session.showAnalysis && context.sentence.trim()) {
      const actions = document.createElement('div'); actions.className = 'analysis-actions';
      const output = document.createElement('div'); output.className = 'analysis-output'; output.setAttribute('aria-live', 'polite');
      menu.append(actions, output);
      let expanded;
      for (const [label, action, field] of [['Explain meaning', 'explainContext', 'explanation'], ['Grammar', 'explainGrammar', 'grammar']]) {
        const control = button(label); control.setAttribute('aria-expanded', 'false'); actions.append(control);
        let answer;
        control.addEventListener('click', async () => {
          expanded?.setAttribute('aria-expanded', 'false');
          expanded = expanded === control ? null : control;
          output.replaceChildren();
          if (!expanded) { layoutDialog(state, menu); return; }
          control.setAttribute('aria-expanded', 'true');
          if (!answer) {
            output.textContent = 'Analyzing…'; layoutDialog(state, menu);
            answer = send({ ...data, action }).catch(error => ({ error: error.message }));
          }
          const response = await answer;
          if (!active() || expanded !== control) return;
          output.replaceChildren();
          if (!response?.ok || !response.result?.[field]) {
            answer = null;
            output.textContent = String(response?.error || 'Analysis unavailable').slice(0, MAX_TEXT);
          } else {
            for (const line of String(response.result[field]).slice(0, MAX_TEXT).split(/\n+/)) {
              if (!line.trim()) continue;
              const paragraph = document.createElement('p'); paragraph.textContent = line.trim(); output.append(paragraph);
            }
          }
          layoutDialog(state, menu);
        });
      }
    }
    menu.append(message);
    layoutDialog(state, menu);
    const preview = send({ action: 'lookupPreview', ...data });
    let lookup = send({ action: 'lookup', ...data });
    let lookupComplete = false, selected = '';
    const previousTranslations = [];
    function withSelection(result) {
      return selected ? { ...result, translation: selected } : result;
    }
    function showTranslations(result) {
      const senses = Array.isArray(result.senses) ? result.senses : [];
      const rows = senses.filter(sense => Array.isArray(sense?.translations) && sense.translations.some(Boolean)).slice(0, 3);
      const other = Array.isArray(result.translations) ? result.translations : [];
      const known = new Set(rows.flatMap(row => row.translations));
      const extra = [...new Set([result.translation, ...other, selected].filter(value => value && !known.has(value)))];
      if (extra.length) rows.unshift({ translations: extra });
      let previousPos = result.pos;
      translation.replaceChildren();
      for (const sense of rows) {
        const row = document.createElement('div'); row.className = 'sense';
        const text = document.createElement('span'); text.className = 'sense-translation';
        for (const value of sense.translations.filter(Boolean)) {
          if (text.childNodes.length) text.append(senses.length ? ', ' : '\n');
          const choice = document.createElement('button'); choice.type = 'button'; choice.className = 'translation-choice';
          choice.textContent = String(value).slice(0, MAX_TEXT); choice.title = 'Use this translation in Anki';
          choice.setAttribute('aria-pressed', String(value === (selected || result.translation)));
          choice.addEventListener('click', () => {
            selected = choice.textContent;
            menu.lookupResult = Object.freeze(withSelection(menu.lookupResult));
            for (const item of translation.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === choice));
          });
          text.append(choice);
        }
        row.append(text);
        if (sense.pos && sense.pos !== previousPos) {
          const pos = document.createElement('span'); pos.className = 'sense-pos'; pos.textContent = ' ' + String(sense.pos).slice(0, MAX_TEXT); row.append(pos);
        }
        previousPos = sense.pos || previousPos; translation.append(row);
      }
    }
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
      sentenceTranslation.textContent = String(result.sentenceTranslation || '').slice(0, MAX_TEXT).trim();
      if (cue && sentenceTranslation.textContent) state.transcript.setTranslation(cue, sentenceTranslation.textContent);
      const aligned = String(result.alignedSentence || result.translation || '').slice(0, MAX_TEXT);
      const escaped = aligned.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = aligned && new RegExp('(^|[^\\p{L}\\p{N}])(' + escaped + ')(?=$|[^\\p{L}\\p{N}])', 'iu').exec(sentenceTranslation.textContent);
      if (match) {
        const text = sentenceTranslation.textContent, at = match.index + match[1].length;
        const mark = document.createElement('mark'); mark.textContent = text.slice(at, at + match[2].length);
        sentenceTranslation.replaceChildren(document.createTextNode(text.slice(0, at)), mark, document.createTextNode(text.slice(at + match[2].length)));
      }
    }
    back.addEventListener('click', () => {
      if (back.disabled || !previousTranslations.length) return;
      menu.lookupResult = Object.freeze({ ...menu.lookupResult, ...previousTranslations.pop() });
      lookup = Promise.resolve({ ok: true, result: menu.lookupResult });
      showSentence(menu.lookupResult); message.textContent = '';
      back.hidden = back.disabled = !previousTranslations.length;
      layoutDialog(state, menu);
    });
    retry.addEventListener('click', () => {
      if (retry.disabled) return;
      const current = { sentenceTranslation: menu.lookupResult?.sentenceTranslation || '', alignedSentence: menu.lookupResult?.alignedSentence || '' };
      const history = [...previousTranslations, current].map(item => item.sentenceTranslation).filter(Boolean).slice(-3);
      retry.disabled = back.disabled = true;
      let streamSeconds = 0;
      message.textContent = 'Translating…';
      const timer = setInterval(() => {
        streamSeconds++;
        if (!sentenceTranslation.textContent) message.textContent = `Translating… ${streamSeconds} s`;
      }, 1000);
      const payload = { action: 'retranslate', ...data, previousTranslations: history };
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
        if (response?.ok && response.result) {
          if (current.sentenceTranslation && current.sentenceTranslation !== response.result.sentenceTranslation) {
            previousTranslations.push(current);
            if (previousTranslations.length > 3) previousTranslations.shift();
          }
          showSentence(response.result); message.textContent = '';
        } else {
          showSentence(current); message.textContent = response?.error || 'Retranslation failed';
        }
      }).catch(error => {
        if (active()) { showSentence(current); message.textContent = String(error.message || error).slice(0, MAX_TEXT); }
      }).finally(() => {
        clearInterval(timer); retry.disabled = false;
        back.hidden = back.disabled = !previousTranslations.length;
        if (active()) layoutDialog(state, menu);
      });
    });
    preview.then(response => {
      if (lookupComplete || state.disposed || state.dialog !== menu || state.lookupGeneration !== generation || !response?.ok || !response.result) return;
      const local = response.result;
      requestAnalysis(local);
      menu.lookupResult = Object.freeze({ ...local });
      definition.textContent = String(local.definition || '').slice(0, MAX_TEXT);
      example.textContent = String(local.example || '').slice(0, MAX_TEXT);
      showTranslations(local);
      layoutDialog(state, menu);
    }).catch(() => { });
    bindMining({ state, menu, context, anki, message,
      getLookup: () => lookup.then(response => response?.ok && response.result
        ? { ...response, result: withSelection(response.result) } : response)
    });
    if (openWhenReady) anki.click();
    lookup.then(response => {
      lookupComplete = true;
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      const result = response && response.ok && response.result && typeof response.result === 'object' ? response.result : null;
      if (!result) { message.textContent = response && response.error || 'Lookup failed; use + Anki to edit manually'; layoutDialog(state, menu); return; }
      menu.lookupResult = Object.freeze({ ...withSelection(result) }); badges.replaceChildren();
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
      showTranslations(result);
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
