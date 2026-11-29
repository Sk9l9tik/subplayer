(function () {
  'use strict';
  if (window.__subplayerContentLoaded) return;
  window.__subplayerContentLoaded = true;

  const MAX_FILE = 2 * 1024 * 1024;
  const MAX_CUES = 20000;
  const MAX_TEXT = 8192;
  const states = new Set();
  let enabled = true;
  let activeState = null;
  let appearance = SubplayerAppearance.normalize(null);

  const styleText = `
    :host{all:initial;color:#ededee;font:14px/1.45 system-ui,sans-serif;color-scheme:dark}
    *{box-sizing:border-box}
    .root{position:fixed;pointer-events:none;overflow:hidden;font:14px/1.45 system-ui,sans-serif;color:#ededee}
    .caption{position:absolute;padding-block:var(--subtitle-line-padding,0px);text-align:center;line-height:1;color:white;pointer-events:none;overflow-wrap:anywhere;filter:blur(var(--subtitle-blur,0px))}
    .caption:hover{filter:none}
    .caption-line{background:var(--subtitle-background,rgba(0,0,0,.8));padding:var(--subtitle-line-padding,0px) 5px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
    .word{display:inline;border:0;border-radius:0;background:none;color:inherit;font:inherit;padding:0;cursor:pointer;pointer-events:auto;overflow-wrap:anywhere}
    .word:hover,.word:focus-visible,.word.selected{background:#aaa32c88;color:#fff6a4;outline:1px solid #dbd16b}
    .bar{position:absolute;left:4px;bottom:4px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;background:#252528;border:1px solid #48484e;border-radius:7px;pointer-events:auto;overflow:auto}
    .button{color:#e9e9ed;background:#39393f;border:1px solid #505057;border-radius:5px;padding:6px 10px;cursor:pointer;font:inherit;white-space:nowrap}
    .button:hover{background:#4b4b54}.button:focus-visible{outline:2px solid #e6cb73;outline-offset:2px}.button:disabled{opacity:.5;cursor:wait}
    .status{font-size:12px;color:#aaaab4;overflow-wrap:anywhere}
    .delay-control{display:flex;align-items:center;gap:5px;font-size:12px}.delay-control input{width:76px;background:#17171b;color:white;border:1px solid #55555e;padding:5px;font:inherit}
    .tools{position:fixed;inset:0;pointer-events:none}
    .menu,.panel{position:fixed;pointer-events:auto;width:min(460px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;background:#252528;border:1px solid #424249;border-radius:9px;box-shadow:0 12px 44px #0009;padding:16px;color:#dedee3;font:14px/1.45 system-ui,sans-serif;overflow-wrap:anywhere}
    .menu h2{font-size:12px;font-weight:400;color:#96969f;margin:0;display:flex;align-items:center;gap:10px}.menu h2:after{content:'';height:1px;background:#45454c;flex:1}
    .hero{display:flex;align-items:center;gap:8px;margin:10px 0 6px}.term{font-size:25px;font-weight:600;line-height:1.2;flex:1;color:#fff;overflow-wrap:anywhere;min-width:0}
    .menu .button{font-size:12px;padding:3px 8px}.close{font-size:18px!important;background:transparent;border:0;color:#b8b8c1;padding:2px 5px!important}
    .badges{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:10px;color:#9999a5;font-size:13px}.badge{padding:0 4px;background:#37373f;border:1px solid #45454f;border-radius:3px;color:#bfc0ca}.level{background:#439863;border-color:#439863;color:#fff}
    .section-title{display:flex;align-items:center;gap:10px;font-size:12px;font-weight:400;color:#96969f;margin:13px 0 7px}.section-title:after{content:'';height:1px;background:#45454c;flex:1}
    .definition,.translation,.context,.sentence-translation{white-space:pre-wrap}.definition{font-size:15px;color:#e6e6ea}.translation{color:#c5c5ce}.sentence-translation{color:#b2b2be;margin-top:8px;font-style:italic}
    mark{color:#ffe64d;background:transparent;font-weight:600}
    .message{color:#bcbcca;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}.message:empty{display:none}.menu .message{margin-top:10px}
    .panel{width:min(580px,calc(100vw - 24px));padding:22px}.panel h2{font-size:20px;font-weight:500;margin:0 0 18px;color:#fff}
    .panel label{display:block;margin:9px 0;color:#bcbcc4;font-size:12px}.panel input,.panel textarea{display:block;width:100%;margin-top:4px;padding:9px 10px;background:#414145;border:0;border-bottom:1px solid #8a8a94;border-radius:3px 3px 0 0;color:#f1f1f4;font:14px/1.4 system-ui,sans-serif}.panel textarea{min-height:58px;resize:vertical}.panel input:focus,.panel textarea:focus{outline:1px solid #e46ba1;border-bottom-color:#e46ba1}.panel input[type=checkbox]{display:inline;width:auto;margin-right:7px}
    .actions{display:flex;gap:8px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap}.primary{background:#c02b68;border-color:#d3447f;color:#fff}.primary:hover{background:#d43b7a}
    .hidden{display:none!important}
  `;

  function button(text) {
    const element = document.createElement('button');
    element.type = 'button'; element.className = 'button'; element.textContent = text;
    return element;
  }
  function fullscreenContainer(video) {
    const full = document.fullscreenElement;
    return full && (full === video || full.contains(video)) ? full : document.documentElement;
  }
  function setStatus(state, value) { state.status.textContent = String(value).slice(0, 300); }
  function preferredState() {
    if (activeState && !activeState.disposed) return activeState;
    return Array.from(states).sort((a, b) => {
      const x = a.video.getBoundingClientRect(), y = b.video.getBoundingClientRect();
      return y.width * y.height - x.width * x.height;
    })[0];
  }
  function settings(state, open) {
    state.settingsOpen = open;
    state.bar.classList.toggle('hidden', !open);
    position(state);
  }
  function makeState(video) {
    const host = document.createElement('div');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    fullscreenContainer(video).appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style'); style.textContent = styleText;
    const root = document.createElement('div'); root.className = 'root';
    const caption = document.createElement('div'); caption.className = 'caption hidden'; SubplayerAppearance.apply(caption, appearance);
    const bar = document.createElement('div'); bar.className = 'bar hidden';
    const tools = document.createElement('div'); tools.className = 'tools';
    const status = document.createElement('span'); status.className = 'status'; status.textContent = 'Ready';
    const importButton = button('Import');
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.srt,.vtt,text/vtt,application/x-subrip'; input.hidden = true;
    const delayLabel = document.createElement('label'); delayLabel.className = 'delay-control hidden'; delayLabel.textContent = 'Subtitle delay (seconds)';
    const delayInput = document.createElement('input'); delayInput.type = 'number'; delayInput.min = '-3600'; delayInput.max = '3600'; delayInput.step = '0.1'; delayInput.value = '0'; delayLabel.append(delayInput);
    const siteCaptions = button('Use site captions'); siteCaptions.classList.add('hidden');
    const use = button('Use selection'), hide = button('Hide'), closeSettings = button('Close settings');
    bar.append(importButton, delayLabel, siteCaptions, use, hide, closeSettings, status, input);
    root.append(caption, bar); shadow.append(style, root, tools);
    const state = { video, host, shadow, root, caption, bar, tools, status, input, delayLabel, delayInput, siteCaptions, cues: null, imported: false, offset: 0, visible: enabled, sentence: '', listeners: [], disposed: false, importGeneration: 0, importTimer: null, settingsOpen: false, dialog: null, dialogReturn: null, lookupGeneration: 0 };
    function listen(target, name, fn, options) {
      target.addEventListener(name, fn, options);
      state.listeners.push(() => target.removeEventListener(name, fn, options));
    }
    listen(importButton, 'click', () => input.click()); listen(input, 'change', () => loadFile(state));
    listen(delayInput, 'change', () => {
      const value = delayInput.valueAsNumber;
      if (!delayInput.value.trim() || !Number.isFinite(value) || !delayInput.validity.valid) { delayInput.value = String(state.offset); return; }
      state.offset = value;
      if (state.imported) state.importTimer();
    });
    listen(siteCaptions, 'click', () => {
      state.importGeneration++; state.imported = false; state.cues = null; state.offset = 0; delayInput.value = '0';
      delayLabel.classList.add('hidden'); siteCaptions.classList.add('hidden'); state.captionSource.setEnabled(enabled, false); position(state);
    });
    listen(use, 'click', () => {
      const selection = shadow.getSelection ? shadow.getSelection() : window.getSelection();
      const text = selection && selection.toString().trim();
      if (text) {
        const selectedRow = node => node && (node.nodeType === 1 ? node : node.parentElement)?.closest('.caption-row');
        const anchorRow = selectedRow(selection.anchorNode), focusRow = selectedRow(selection.focusNode);
        if (anchorRow || focusRow) {
          if (anchorRow !== focusRow) setStatus(state, 'Select one row');
          else showWord(state, text, anchorRow.dataset.sentence, true, use);
        } else showWord(state, text, state.sentence, true, use);
      } else setStatus(state, 'Select a phrase first');
    });
    listen(hide, 'click', () => { enabled = false; refreshAll(); });
    listen(closeSettings, 'click', () => settings(state, false));
    for (const event of ['timeupdate', 'seeked', 'loadedmetadata']) listen(video, event, () => { if (state.imported && state.importTimer) state.importTimer(); });
    listen(window, 'resize', () => position(state)); listen(window, 'scroll', () => position(state), true);
    listen(document, 'transitionend', () => position(state), true); listen(document, 'animationend', () => position(state), true);
    listen(document, 'fullscreenchange', () => { fullscreenContainer(video).appendChild(host); position(state); });
    listen(caption, 'contextmenu', event => { event.preventDefault(); event.stopPropagation(); activeState = state; settings(state, true); });
    const resize = new ResizeObserver(() => position(state)); resize.observe(video); resize.observe(bar); state.resize = resize;
    state.captionSource = SubplayerCaptions.attach(video, (text, secondary) => {
      if (state.disposed || state.imported) return;
      if (text) display(state, text, secondary); else clearCaption(state);
    });
    state.captionSource.setSecondaryLanguage(appearance.secondaryLanguage);
    state.captionSource.setEnabled(enabled);
    position(state); states.add(state); return state;
  }
  function display(state, text, secondary = '') {
    if (!state.visible || !enabled) return;
    text = String(text).slice(0, MAX_TEXT); secondary = String(secondary).slice(0, MAX_TEXT);
    const key = text + '\u0000' + secondary;
    if (state.captionText === key && !state.caption.classList.contains('hidden')) return;
    state.captionText = key; state.sentence = text; state.caption.replaceChildren();
    for (const sentence of [text, secondary].filter(Boolean)) {
      const row = document.createElement('div'); row.className = 'caption-row'; row.dataset.sentence = sentence;
      const line = document.createElement('span'); line.className = 'caption-line';
      for (const token of sentence.match(/\s+|[^\s]+/g) || []) {
        if (/^\s+$/.test(token)) { line.append(document.createTextNode(token)); continue; }
        const word = button(token); word.className = 'word';
        const clean = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, '');
        word.addEventListener('click', event => {
          event.preventDefault(); event.stopPropagation();
          let selected = clean || token;
          if (event.shiftKey && state.phraseStart && row.contains(state.phraseStart)) {
            let first = state.phraseStart, last = word;
            if (first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING) [first, last] = [last, first];
            const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last); selected = range.toString().trim();
            state.phraseStart = null;
          } else state.phraseStart = word;
          showWord(state, selected, sentence, event.shiftKey, word);
        });
        word.addEventListener('mouseenter', event => { if (event.shiftKey) showWord(state, clean || token, sentence, false, word); });
        line.append(word);
      }
      row.append(line); state.caption.append(row);
    }
    state.phraseStart = null;
    state.caption.classList.remove('hidden'); position(state);
  }
  function clearCaption(state) { state.caption.classList.add('hidden'); state.captionText = ''; }
  function controlInset(state, rect) {
    const video = state.video;
    let inset = video.controls ? 56 : 0;
    const players = '.html5-video-player,.screen-player,.video-js,.jwplayer,.plyr,.shaka-video-container,.dplayer';
    const player = video.closest(players);
    if (!player) return inset;
    if (player.matches('.html5-video-player')) {
      if (state.youtubePlayer !== player || state.youtubeWidth !== rect.width || state.youtubeHeight !== rect.height) {
        state.youtubePlayer = player; state.youtubeWidth = rect.width; state.youtubeHeight = rect.height; state.youtubeInset = 56;
      }
      const bar = player.querySelector('.ytp-chrome-bottom');
      if (bar && bar.closest(players) === player) {
        const box = bar.getBoundingClientRect();
        if (box.width && box.height && box.right > rect.left && box.left < rect.right) {
          state.youtubeInset = Math.max(state.youtubeInset, box.height + Math.max(0, rect.bottom - box.bottom) + 6);
        }
      }
      return Math.max(inset, state.youtubeInset);
    }
    const controls = player.querySelectorAll('.ytp-chrome-bottom,.vjs-control-bar,.jw-controlbar,.plyr__controls,.shaka-controls-container,.dplayer-controller,.player-controls,[role="slider"],[aria-label*="seek" i],input[type="range"]');
    for (const control of Array.from(controls).slice(0, 40)) {
      if (control.closest(players) !== player) continue;
      const box = control.getBoundingClientRect();
      if (!box.width || !box.height || box.right <= rect.left || box.left >= rect.right || box.bottom <= rect.top || box.top >= rect.bottom || box.top < rect.top + rect.height / 2) continue;
      let visible = true;
      for (let node = control; node && node !== player.parentElement; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) { visible = false; break; }
      }
      if (visible) inset = Math.max(inset, rect.bottom - box.top + 6);
    }
    return inset;
  }
  function position(state) {
    if (state.disposed) return;
    const rect = state.video.getBoundingClientRect();
    state.host.style.display = state.visible && enabled && rect.width && rect.height && document.fullscreenElement !== state.video ? 'block' : 'none';
    state.root.style.left = rect.left + 'px'; state.root.style.top = rect.top + 'px';
    state.root.style.width = rect.width + 'px'; state.root.style.height = rect.height + 'px';
    state.caption.style.width = appearance.width + '%'; state.caption.style.left = (100 - appearance.width) / 2 + '%';
    state.bar.style.maxWidth = Math.max(0, Math.min(rect.width - 8, window.innerWidth - Math.max(0, rect.left) - 8)) + 'px';
    state.bar.style.maxHeight = Math.max(0, rect.height - 8) + 'px';
    const toolbarHeight = state.settingsOpen ? state.bar.getBoundingClientRect().height + 12 : 0;
    const space = Math.max(0, rect.height - state.caption.getBoundingClientRect().height);
    state.caption.style.top = appearance.alignment === 'top' ? Math.min(space, appearance.topOffset) + 'px' : '';
    state.caption.style.bottom = appearance.alignment === 'bottom' ? Math.min(space, Math.max(toolbarHeight, appearance.bottomOffset, controlInset(state, rect))) + 'px' : '';
    if (state.dialog) layoutDialog(state, state.dialog);
  }
  function refresh(state) {
    state.visible = enabled;
    if (!enabled) closeDialog(state);
    position(state); state.captionSource.setEnabled(enabled, state.imported);
    if (enabled && state.imported && state.importTimer) state.importTimer();
  }
  function refreshAll() { states.forEach(refresh); }
  async function loadFile(state) {
    const file = state.input.files && state.input.files[0]; state.input.value = ''; if (!file) return;
    const generation = ++state.importGeneration;
    if (file.size > MAX_FILE) { setStatus(state, 'File exceeds 2 MB limit'); return; }
    try {
      const text = await file.text();
      if (state.disposed || generation !== state.importGeneration) return;
      const cues = SubplayerSubtitles.parse(text).slice(0, MAX_CUES);
      if (!cues.length) { setStatus(state, 'No valid SRT/VTT cues found'); return; }
      state.cues = cues; state.imported = true; state.offset = 0; state.delayInput.value = '0';
      state.delayLabel.classList.remove('hidden'); state.siteCaptions.classList.remove('hidden');
      enabled = true;
      if (!state.importTimer) state.importTimer = () => {
        if (state.disposed || !state.imported) return;
        const cuesNow = SubplayerSubtitles.activeAt(state.cues, state.video.currentTime - state.offset);
        if (cuesNow.length) display(state, cuesNow.map(cue => cue.text).join(' ')); else clearCaption(state);
      };
      setStatus(state, 'Imported ' + cues.length + ' cues'); refreshAll();
    } catch (_) { if (!state.disposed && generation === state.importGeneration) setStatus(state, 'Could not read subtitle file'); }
  }
  function speak(word) {
    if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(word));
  }
  function dialogKeys(state, event) {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); closeDialog(state); return; }
    if (event.key !== 'Tab') return;
    const items = Array.from(state.dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)'));
    const first = items[0], last = items[items.length - 1], focused = state.shadow.activeElement;
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (focused === first || focused === state.dialog)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (focused === last || focused === state.dialog)) { event.preventDefault(); first.focus(); }
  }
  function mountDialog(state, dialog) {
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); dialog.tabIndex = -1;
    dialog.addEventListener('keydown', event => dialogKeys(state, event));
    for (const name of ['keyup', 'keypress', 'click', 'pointerdown']) dialog.addEventListener(name, event => event.stopPropagation());
    state.tools.replaceChildren(dialog); state.dialog = dialog;
    layoutDialog(state, dialog); dialog.focus();
  }
  function closeDialog(state) {
    if (!state.dialog) return;
    state.lookupGeneration++; state.dialog.remove(); state.dialog = null;
    if (state.dialogReturn && state.dialogReturn.isConnected) state.dialogReturn.focus();
    state.dialogReturn = null;
  }
  function layoutDialog(state, dialog) {
    const width = Math.min(dialog.classList.contains('panel') ? 580 : 460, window.innerWidth - 24);
    dialog.style.width = width + 'px';
    const rect = state.caption.getBoundingClientRect(), height = dialog.getBoundingClientRect().height;
    let left = rect.left + (rect.width - width) / 2;
    let top = rect.top - height - 14;
    if (dialog.classList.contains('panel')) { left = (window.innerWidth - width) / 2; top = (window.innerHeight - height) / 2; }
    dialog.style.left = Math.max(12, Math.min(window.innerWidth - width - 12, left)) + 'px';
    dialog.style.top = Math.max(12, Math.min(window.innerHeight - height - 12, top)) + 'px';
  }
  function sectionTitle(text) {
    const title = document.createElement('h3'); title.className = 'section-title'; title.textContent = text; return title;
  }
  function showWord(state, word, sentence, phrase, anchor) {
    if (!word) return;
    activeState = state; state.video.pause();
    states.forEach(other => { if (other !== state) closeDialog(other); });
    const generation = ++state.lookupGeneration;
    const context = Object.freeze({ word: String(word).slice(0, MAX_TEXT), sentence: String(sentence).slice(0, MAX_TEXT), phrase: !!phrase });
    const menu = document.createElement('section'); menu.className = 'menu'; menu.setAttribute('aria-label', 'Dictionary');
    const title = document.createElement('h2'); title.textContent = 'Dictionary';
    const hero = document.createElement('div'); hero.className = 'hero';
    const term = document.createElement('span'); term.className = 'term'; term.textContent = context.word;
    const pronunciation = button('Speak'); pronunciation.title = 'Pronounce word'; pronunciation.addEventListener('click', () => speak(context.word));
    const anki = button('+ Anki'), close = button('×'); close.classList.add('close'); close.setAttribute('aria-label', 'Close');
    hero.append(term, pronunciation, anki, close);
    const badges = document.createElement('div'); badges.className = 'badges';
    const definition = document.createElement('div'); definition.className = 'definition';
    const translation = document.createElement('div'); translation.className = 'translation';
    const contextLine = document.createElement('div'); contextLine.className = 'context';
    const at = context.sentence.toLowerCase().indexOf(context.word.toLowerCase());
    if (at >= 0) {
      const mark = document.createElement('mark'); mark.textContent = context.sentence.slice(at, at + context.word.length);
      contextLine.append(document.createTextNode(context.sentence.slice(0, at)), mark, document.createTextNode(context.sentence.slice(at + context.word.length)));
    } else contextLine.textContent = context.sentence;
    const sentenceTranslation = document.createElement('div'); sentenceTranslation.className = 'sentence-translation';
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status'); message.textContent = 'Looking up…';
    menu.append(title, hero, badges, definition, sectionTitle('Translations'), translation, sectionTitle('Context'), contextLine, sentenceTranslation, message);
    state.dialogReturn = anchor || state.shadow.activeElement || document.activeElement;
    mountDialog(state, menu);
    close.addEventListener('click', () => closeDialog(state));
    const lookup = send({ action: 'lookup', word: context.word, sentence: context.sentence });
    anki.addEventListener('click', () => openPanel(state, context, menu.lookupResult || {}, lookup));
    lookup.then(response => {
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      const result = response && response.ok && response.result && typeof response.result === 'object' ? response.result : null;
      if (!result) { message.textContent = response && response.error || 'Lookup failed; use + Anki to edit manually'; layoutDialog(state, menu); return; }
      menu.lookupResult = Object.freeze({ ...result }); badges.replaceChildren();
      for (const [kind, value] of [['level', result.level], ['ipa', result.ipa], ['pos', result.pos]]) {
        if (!value) continue;
        const badge = document.createElement('span'); badge.className = kind === 'ipa' ? 'ipa' : 'badge ' + kind; badge.textContent = String(value).slice(0, MAX_TEXT); badges.append(badge);
      }
      definition.textContent = String(result.definition || 'No definition available').slice(0, MAX_TEXT);
      translation.textContent = String(result.translation || 'No translation available').slice(0, MAX_TEXT);
      sentenceTranslation.textContent = String(result.sentenceTranslation || '').slice(0, MAX_TEXT);
      message.textContent = result.warning ? 'Warning: ' + String(result.warning).slice(0, MAX_TEXT) : '';
      layoutDialog(state, menu);
    }).catch(error => {
      if (state.disposed || state.dialog !== menu || state.lookupGeneration !== generation) return;
      message.textContent = String(error.message || error).slice(0, MAX_TEXT); layoutDialog(state, menu);
    });
  }
  function openPanel(state, context, result, lookup) {
    state.lookupGeneration++;
    const panel = document.createElement('form'); panel.className = 'panel'; panel.setAttribute('aria-label', 'Anki Export');
    const title = document.createElement('h2'); title.textContent = 'Anki Export'; panel.append(title);
    const values = { sentence: context.sentence, definition: result.definition || '', word: context.word, translation: result.translation || '', sentenceTranslation: result.sentenceTranslation || '', source: document.title || location.hostname, url: location.href, tags: '' };
    const fields = {}, edited = new Set();
    for (const name of Object.keys(values)) {
      const label = document.createElement('label'); label.textContent = name;
      const input = document.createElement(['sentence', 'definition', 'translation', 'sentenceTranslation'].includes(name) ? 'textarea' : 'input');
      input.name = name; input.value = String(values[name]).slice(0, MAX_TEXT); label.append(input); panel.append(label); fields[name] = input;
      input.addEventListener('input', () => edited.add(name));
    }
    const picture = document.createElement('input'); picture.type = 'checkbox';
    const pictureLabel = document.createElement('label'); pictureLabel.append(picture, document.createTextNode('Attach screenshot (if available)')); panel.append(pictureLabel);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status');
    const actions = document.createElement('div'); actions.className = 'actions';
    const pronunciation = button('Speak'), save = button('Export'), cancel = button('Cancel'); save.type = 'submit'; save.classList.add('primary');
    pronunciation.addEventListener('click', () => speak(fields.word.value)); cancel.addEventListener('click', () => closeDialog(state));
    actions.append(pronunciation, cancel, save); panel.append(message, actions); mountDialog(state, panel); fields.sentence.focus();
    lookup.then(response => {
      if (state.disposed || state.dialog !== panel || save.disabled) return;
      const found = response && response.ok && response.result;
      if (!found || typeof found !== 'object') { message.textContent = response && response.error || 'Lookup failed; fields can be edited manually'; return; }
      for (const name of ['definition', 'translation', 'sentenceTranslation']) {
        if (!edited.has(name) && found[name]) fields[name].value = String(found[name]).slice(0, MAX_TEXT);
      }
      if (found.warning) message.textContent = 'Warning: ' + String(found.warning).slice(0, MAX_TEXT);
      layoutDialog(state, panel);
    }).catch(error => {
      if (!state.disposed && state.dialog === panel && !save.disabled) message.textContent = String(error.message || error).slice(0, MAX_TEXT);
    });
    panel.addEventListener('submit', async event => {
      event.preventDefault(); save.disabled = true; message.textContent = 'Exporting…';
      const data = { action: 'export' };
      for (const name of Object.keys(fields)) data[name] = fields[name].value.slice(0, MAX_TEXT);
      data.tags = fields.tags.value.split(',').map(tag => tag.trim()).filter(Boolean);
      if (picture.checked) {
        const image = screenshot(state.video);
        if (!image) { message.textContent = 'Screenshot unavailable; export was not sent'; save.disabled = false; return; }
        data.picture = image;
      }
      try {
        const response = await send(data);
        if (state.disposed || state.dialog !== panel) return;
        message.textContent = response && response.ok ? 'Exported' : response && response.error || 'Export failed'; setStatus(state, message.textContent);
      } catch (error) { if (state.dialog === panel) message.textContent = String(error.message || error).slice(0, MAX_TEXT); }
      finally { if (state.dialog === panel) save.disabled = false; }
    });
  }
  function send(message) {
    try { const api = typeof browser !== 'undefined' ? browser : chrome; return Promise.resolve(api.runtime.sendMessage(message)); }
    catch (error) { return Promise.reject(error); }
  }
  function screenshot(video) {
    try {
      const canvas = document.createElement('canvas'); canvas.width = Math.min(video.videoWidth, 1280); canvas.height = Math.round(canvas.width * video.videoHeight / video.videoWidth);
      if (!canvas.width || !canvas.height) return null;
      const context = canvas.getContext('2d'); if (!context) return null;
      context.drawImage(video, 0, 0, canvas.width, canvas.height); return canvas.toDataURL('image/jpeg', .75).split(',')[1];
    } catch (_) { return null; }
  }
  function dispose(state) {
    if (state.disposed) return;
    state.disposed = true; state.importGeneration++; state.lookupGeneration++;
    state.listeners.forEach(remove => remove()); state.resize.disconnect(); state.captionSource.dispose(); state.host.remove(); states.delete(state);
    if (activeState === state) activeState = null;
    delete state.video.__subplayerState;
  }
  function addOrRefresh(video) {
    const state = video.__subplayerState;
    if (!state) { video.__subplayerState = makeState(video); return; }
    if (state.disposed) return;
    if (state.host.parentNode !== fullscreenContainer(video)) fullscreenContainer(video).appendChild(state.host);
    state.captionSource.refresh(); position(state);
  }
  function scanVideos(root) {
    if (root.nodeType !== 1) return;
    if (root.matches('video')) addOrRefresh(root);
    root.querySelectorAll('video').forEach(addOrRefresh);
  }
  const observer = new MutationObserver(records => {
    const hosts = new Set(Array.from(states, state => state.host));
    const changes = records.filter(record => !hosts.has(record.target));
    for (const record of changes) {
      record.addedNodes.forEach(scanVideos);
      record.removedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        states.forEach(state => { if (!state.video.isConnected && (node === state.video || node.contains(state.video))) dispose(state); });
      });
    }
    if (changes.length) states.forEach(position);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'controls'] }); scanVideos(document.documentElement);
  if (document.fonts) document.fonts.addEventListener('loadingdone', () => {
    states.forEach(state => { SubplayerAppearance.apply(state.caption, appearance); position(state); });
  });
  if (typeof browser !== 'undefined' && browser.storage) {
    let revision = 0;
    const updateAppearance = value => {
      appearance = SubplayerAppearance.normalize(value);
      states.forEach(state => { SubplayerAppearance.apply(state.caption, appearance); state.captionSource.setSecondaryLanguage(appearance.secondaryLanguage); position(state); });
    };
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.subtitleAppearance) return;
      revision++; updateAppearance(changes.subtitleAppearance.newValue);
    });
    browser.storage.local.get('subtitleAppearance').then(saved => {
      if (revision === 0) updateAppearance(saved.subtitleAppearance);
    }).catch(() => { states.forEach(state => setStatus(state, 'Appearance settings unavailable; using defaults')); });
  }
  if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.onMessage) browser.runtime.onMessage.addListener(message => {
    if (!message || !['toggle', 'import', 'settings'].includes(message.action)) return;
    if (message.action === 'toggle') {
      if (!states.size) return;
      enabled = !enabled; refreshAll(); return Promise.resolve({ ok: true });
    }
    const state = preferredState(); if (!state) return;
    if (message.action === 'settings') { enabled = true; refreshAll(); settings(state, typeof message.open === 'boolean' ? message.open : !state.settingsOpen); }
    else { enabled = true; refreshAll(); state.input.click(); }
    return Promise.resolve({ ok: true });
  });
  window.addEventListener('keydown', event => {
    if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'o') {
      const state = preferredState(); if (!state) return;
      event.preventDefault(); settings(state, !state.settingsOpen);
    }
  });
  document.addEventListener('pointerdown', event => {
    states.forEach(state => { if (state.host.contains(event.target) || state.video === event.target) activeState = state; });
  }, true);
})();
