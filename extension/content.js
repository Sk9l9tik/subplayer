(function() {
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
  const particles = new Set('about across after ahead along around aside away back by down forward in into off on out over through together under up'.split(' '));
  const phrasalVerbs = new Map(Object.entries({
    'turn out': ['turn', 'turned', 'turning', 'turns'],
    'end up': ['end', 'ends', 'ended', 'ending'], 'eat up': ['eat', 'eats', 'ate', 'eaten', 'eating'],
    'stick out': ['stick', 'sticks', 'stuck', 'sticking'],
    'break down': ['break', 'broke', 'broken', 'breaking', 'breaks'], 'bring up': ['bring', 'brought', 'bringing', 'brings'],
    'call off': ['call', 'called', 'calling', 'calls'], 'carry on': ['carry', 'carried', 'carrying', 'carries'],
    'come back': ['come', 'came', 'coming', 'comes'], 'come in': ['come', 'came', 'coming', 'comes'], 'come out': ['come', 'came', 'coming', 'comes'],
    'find out': ['find', 'found', 'finding', 'finds'], 'get along': ['get', 'got', 'gotten', 'getting', 'gets'], 'get back': ['get', 'got', 'gotten', 'getting', 'gets'],
    'get up': ['get', 'got', 'gotten', 'getting', 'gets'], 'give up': ['give', 'gave', 'given', 'giving', 'gives'],
    'go on': ['go', 'went', 'gone', 'going', 'goes'], 'go out': ['go', 'went', 'gone', 'going', 'goes'], 'grow up': ['grow', 'grew', 'grown', 'growing', 'grows'],
    'look after': ['look', 'looked', 'looking', 'looks'], 'look for': ['look', 'looked', 'looking', 'looks'], 'look up': ['look', 'looked', 'looking', 'looks'],
    'pick up': ['pick', 'picked', 'picking', 'picks'], 'put on': ['put', 'putting', 'puts'], 'run away': ['run', 'ran', 'running', 'runs'],
    'set up': ['set', 'setting', 'sets'], 'take off': ['take', 'took', 'taken', 'taking', 'takes'], 'turn on': ['turn', 'turned', 'turning', 'turns'],
    'wake up': ['wake', 'woke', 'woken', 'waking', 'wakes'], 'work out': ['work', 'worked', 'working', 'works'], 'roll out': ['roll', 'rolled', 'rolling', 'rolls']
  }));

  const styleText = `
    :host{all:initial;color:#ededee;font:14px/1.45 system-ui,sans-serif;color-scheme:dark}
    *{box-sizing:border-box}
    .root{position:absolute;pointer-events:none;overflow:hidden;font:14px/1.45 system-ui,sans-serif;color:#ededee}
    .caption{position:absolute;min-width:0;overflow:hidden;text-align:center;line-height:1;color:white;pointer-events:none;overflow-wrap:anywhere;filter:blur(var(--subtitle-blur,0px))}
    .caption:hover{filter:none}
    .caption-row{white-space:pre-line}
    .caption-row:first-child{min-height:2lh}
    .caption-row.rolling{max-height:2lh;overflow:hidden}
    .caption-line{background:var(--subtitle-background,rgba(0,0,0,.8));padding:var(--subtitle-line-padding,0px) 5px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
    .word{display:inline;border:0;border-radius:0;background:none;color:inherit;font:inherit;line-height:inherit;position:relative;isolation:isolate;padding:0;cursor:pointer;pointer-events:auto;overflow-wrap:anywhere}
    .word:focus-visible{outline:none}
    .word:is(:hover,:focus-visible,.selected)::before{content:"";position:absolute;inset:1px 0;background:#aaa32c88;border:1px solid #dbd16b;z-index:-1;pointer-events:none}
    .bar{position:absolute;left:4px;bottom:4px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;background:#252528;border:1px solid #48484e;border-radius:7px;pointer-events:auto;overflow:auto}
    .button{color:#e9e9ed;background:#39393f;border:1px solid #505057;border-radius:5px;padding:6px 10px;cursor:pointer;font:inherit;white-space:nowrap}
    .button:hover{background:#4b4b54}.button:focus-visible{outline:2px solid #e6cb73;outline-offset:2px}.button:disabled{opacity:.5;cursor:wait}
    .status{font-size:12px;color:#aaaab4;overflow-wrap:anywhere}
    .delay-control{display:flex;align-items:center;gap:5px;font-size:12px}.delay-control input{width:76px;background:#17171b;color:white;border:1px solid #55555e;padding:5px;font:inherit}
    .tools{position:fixed;inset:0;pointer-events:none}
    .menu,.panel{position:fixed;pointer-events:auto;width:min(460px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;background:#252529;border:1px solid #35353e;border-radius:8px;box-shadow:0 12px 44px #0009;padding:15px;color:#dedee3;font:14px/1.45 system-ui,sans-serif;overflow-wrap:anywhere}
    .menu{display:flex;flex-direction:column;gap:6px;background:rgba(28,28,32,.96);border-color:#3a3a42;padding:10px 14px 12px;color:#e6e6e6;font-size:15px}
    .menu h2{font-size:12px;font-weight:400;color:#8a8a93;margin:0;display:flex;align-items:center;gap:8px}.menu h2:after{content:'';height:1px;background:#44444c;flex:1}
    .hero{display:flex;align-items:center;gap:8px}.term{font-size:22px;font-weight:600;line-height:1.2;flex:0 1 auto;color:#fff;overflow-wrap:anywhere;min-width:0}.hero .anki{margin-left:auto;flex:none}
    .menu .button{font-size:12px;padding:2px 8px;border-radius:4px}.menu .hero .button:not(.close){background:#34343c;border-color:#4a4a54}.close{font-size:18px!important;background:transparent;border:0;color:#b8b8c1;padding:2px 5px!important}
    .badges{display:flex;align-items:center;gap:4px;flex-wrap:wrap;color:#8a8a93;font-size:12px}.badge{height:16px;line-height:14px;padding:0 4px;background:#2e2e35;border:1px solid #3a3a42;border-radius:3px;color:#c8c8d0}.level{background:#9333ea;border-color:transparent;color:#fff;font-weight:600}.level[data-level=A]{background:#3f9d5a}.level[data-level=B]{background:#3b78c4}.ipa{color:#8a8a93;font-size:14px}.example{color:#b4b4be;font-size:14px}.synonyms{color:#8a8a93;font-size:14px}.synonyms span{font-style:italic}
    .phrase-notes{font-size:14px;line-height:1.45;white-space:pre-line;overflow-wrap:anywhere}
    .phrase-notes summary{cursor:pointer;color:#cfe3ff}.phrase-notes p{margin:5px 0}.phrase-notes p:last-child{color:#c8c8d0}
    .components{padding-top:4px;min-width:0}.components-title{font-size:12px;color:#8a8a93}.components-list{display:flex;flex-direction:column;gap:4px;min-width:0}.component{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;min-width:0;background:#2a2a30;border:1px solid #34343c;border-radius:6px;padding:4px 10px}.component-part{flex:none;max-width:100%;overflow:hidden;text-overflow:ellipsis;color:#cfe3ff;font-size:19px;white-space:nowrap;overflow-wrap:normal;word-break:normal}.component-meaning{flex:1 1 160px;min-width:0;color:#c8c8d0;font-size:14px;overflow-wrap:break-word}
    .sentence-translation-row{display:flex;align-items:flex-end;gap:8px;min-width:0}.sentence-translation-row .sentence-translation{flex:1;min-width:0}.sentence-translation-row .button{flex:none;margin-left:auto}
    .section-title{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:400;color:#8a8a93;margin:4px 0 0}.section-title:after{content:'';height:1px;background:#44444c;flex:1}
    .definition,.translation,.context,.sentence-translation{white-space:pre-wrap}.definition{font-size:16px;color:#e6e6e6}
    .menu :is(.context,.translation,.sense,.sense-translation){font:400 15px/1.45 system-ui,sans-serif;color:#e6e6e6}
    .sense+.sense{margin-top:6px}.sense-pos{color:#8a8a93;font-size:13px;font-weight:400}.sentence-translation{color:#b8b8c0}.menu :is(.badges,.definition,.example,.synonyms,.components,.sentence-translation):empty{display:none}
    mark{color:#e5c100;background:transparent;font-weight:inherit}
    .message{color:#bcbcca;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}.message:empty{display:none}.menu .message{margin-top:10px}
    .panel{width:min(480px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:15px;display:grid;grid-template-columns:minmax(0,1fr);gap:5px 0}.panel h2{grid-column:1/-1;font-size:18px;font-weight:500;margin:0 0 4px;color:#fff}
    .panel label{display:block;min-width:0;margin:0;color:#bcbcc4;font-size:12px}.panel input,.panel textarea{display:block;box-sizing:border-box;width:100%;margin-top:4px;padding:7px 9px;background:#36363c;border:1px solid #505058;border-radius:4px;color:#f1f1f4;font:14px/1.4 system-ui,sans-serif}.panel textarea{height:48px;min-height:40px;resize:vertical}.panel input:focus,.panel textarea:focus{outline:1px solid #e46ba1;border-color:#e46ba1}.panel input[type=checkbox]{display:inline;width:auto;margin:0 5px 0 0}.panel [data-field=translation] textarea{height:30px;min-height:30px}.panel [data-field=sentence]{grid-column:1/-1}.panel .picture-option{align-self:center}.panel .audio-clip,.panel>.message,.panel>.actions{grid-column:1/-1}.panel>.actions{margin-top:0}.panel .audio-clip>.section-title{margin:0}.panel .audio-clip>.audio-range-text{display:none}.panel .audio-actions{margin-top:4px}.panel .audio-actions .button,.panel>.actions .button{padding:4px 9px;font-size:12px}.panel .audio-range-hints{margin-bottom:4px}.panel .audio-note{font-size:11px;color:#aaaab4;margin-top:3px}.panel .audio-note:empty{display:none}
    .panel .extra-fields{min-width:0;border-top:1px solid #505058;padding-top:6px}.panel .extra-fields summary{color:#bcbcc4;font-size:12px;cursor:pointer}.panel .extra-fields label{margin-top:8px}
    @media(max-width:480px){.panel{gap:6px 8px;padding:10px}.panel input,.panel textarea{font-size:12px}}
    .audio-clip label{display:block;font-size:12px;margin:6px 0}.audio-timeline{display:flex;align-items:flex-start;gap:8px}.audio-timeline-track{flex:1;min-width:0}.audio-zoom{display:flex;gap:3px;padding-top:5px}.audio-zoom .button{padding:2px 6px;min-width:25px}.audio-range{--start:0%;--end:100%;position:relative;height:32px;margin:5px 0}.audio-range:before{content:'';position:absolute;left:10px;right:10px;top:14px;height:4px;border-radius:3px;background:linear-gradient(to right,#5b5761 0%,#5b5761 var(--start),#ed3884 var(--start),#ed3884 var(--end),#5b5761 var(--end),#5b5761 100%)}.audio-range input[type=range]{appearance:none;position:absolute;inset:0;width:100%;height:32px;margin:0;padding:0;border:0;border-radius:0;background:transparent;pointer-events:none}.audio-range input[type=range]::-webkit-slider-runnable-track{height:4px;background:transparent}.audio-range input[type=range]::-moz-range-track{height:4px;background:transparent}.audio-range input[type=range]::-webkit-slider-thumb{appearance:none;width:20px;height:20px;margin-top:-8px;border:0;border-radius:50%;background:#ed3884;pointer-events:auto;cursor:ew-resize}.audio-range input[type=range]::-moz-range-thumb{width:20px;height:20px;border:0;border-radius:50%;background:#ed3884;pointer-events:auto;cursor:ew-resize}.audio-range input:focus-visible{outline:2px solid #fff;outline-offset:3px}.audio-range-hints{display:flex;justify-content:space-between;color:#bcbcc4;font-size:12px;margin-bottom:8px}.audio-markers{position:relative;height:55px;margin:0 10px;overflow:hidden}.audio-marker{position:absolute;top:0;transform:translateX(-50%);width:2px;height:7px;padding:0;color:#aaa;background:#777;border:0;font:12px system-ui,sans-serif;cursor:pointer}.audio-marker-label{position:absolute;top:7px;left:1px;transform:translateX(-50%);padding:3px 8px;width:max-content;max-width:85px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:12px;background:#17171b}.audio-marker.near-start .audio-marker-label{transform:none}.audio-marker.near-end .audio-marker-label{transform:translateX(-100%)}.audio-marker.staggered .audio-marker-label{top:29px}.audio-marker.selected{color:#fff;background:#ed3884}.audio-marker.selected .audio-marker-label{background:#35353b}.audio-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
    .actions{display:flex;gap:8px;justify-content:flex-end;margin-top:18px;flex-wrap:wrap}.primary{background:#c02b68;border-color:#d3447f;color:#fff}.primary:hover{background:#d43b7a}
    .hidden{display:none!important}
  `;

  function button(text) {
    const element = document.createElement('button');
    element.type = 'button'; element.className = 'button'; element.textContent = text;
    return element;
  }
  const positionedParents = new Map();
  const playerSelector = '.html5-video-player,.screen-player,.video-js,.jwplayer,.plyr,.shaka-video-container,.dplayer';
  function captionParent(video) {
    const player = video.closest(playerSelector);
    const full = document.fullscreenElement;
    if (full && full !== video && full.contains(video) && player && !full.contains(player)) return video.parentElement || full;
    if (player) {
      for (let node = video.parentElement; node && node !== player; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowY + style.overflowX)) return video.parentElement;
      }
    }
    return player || video.parentElement || document.documentElement;
  }
  function mountCaptionHost(state) {
    const parent = captionParent(state.video);
    if (state.mountParent === parent && state.host.parentNode === parent) return;
    releaseParent(state);
    let ownership = positionedParents.get(parent);
    if (!ownership) {
      ownership = { count: 0, changed: getComputedStyle(parent).position === 'static', value: parent.style.position };
      if (ownership.changed) parent.style.position = 'relative';
      positionedParents.set(parent, ownership);
    }
    ownership.count++; state.mountParent = parent; state.parentOwnership = ownership;
    parent.appendChild(state.host);
  }
  function releaseParent(state) {
    const parent = state.mountParent, ownership = state.parentOwnership;
    if (!parent || !ownership) return;
    if (--ownership.count === 0) {
      if (ownership.changed && parent.style.position === 'relative') parent.style.position = ownership.value;
      positionedParents.delete(parent);
    }
    state.mountParent = null; state.parentOwnership = null;
  }
  function fullscreenContainer(video) {
    const full = document.fullscreenElement;
    return full && full !== video && full.contains(video) ? full : document.documentElement;
  }
  function mountPortal(state) { const parent = fullscreenContainer(state.video); if (state.portal.parentNode !== parent) parent.appendChild(state.portal); }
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
    const portal = document.createElement('div');
    host.style.cssText = 'all:initial;position:absolute;z-index:2147483647;pointer-events:none';
    portal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'open' });
    const portalShadow = portal.attachShadow({ mode: 'open' });
    const portalStyle = document.createElement('style'); portalStyle.textContent = styleText;
    const portalTools = document.createElement('div'); portalTools.className = 'tools';
    portalShadow.append(portalStyle, portalTools);
    const style = document.createElement('style'); style.textContent = styleText;
    const root = document.createElement('div'); root.className = 'root';
    const caption = document.createElement('div'); caption.className = 'caption hidden'; SubplayerAppearance.apply(caption, appearance);
    const bar = document.createElement('div'); bar.className = 'bar hidden';
    const status = document.createElement('span'); status.className = 'status'; status.textContent = 'Ready';
    const importButton = button('Import');
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.srt,.vtt,text/vtt,application/x-subrip'; input.hidden = true;
    const delayLabel = document.createElement('label'); delayLabel.className = 'delay-control hidden'; delayLabel.textContent = 'Subtitle delay (seconds)';
    const delayInput = document.createElement('input'); delayInput.type = 'number'; delayInput.min = '-3600'; delayInput.max = '3600'; delayInput.step = '0.1'; delayInput.value = '0'; delayLabel.append(delayInput);
    const siteCaptions = button('Use site captions'); siteCaptions.classList.add('hidden');
    const trackSwitch = button('Switch subtitle track'); trackSwitch.classList.add('hidden');
    const use = button('Use selection'), hide = button('Hide'), closeSettings = button('Close settings');
    bar.append(importButton, delayLabel, siteCaptions, trackSwitch, use, hide, closeSettings, status, input);
    root.append(caption, bar);
    shadow.append(style, root);
    const state = { video, host, portal, shadow, root, caption, bar, tools: portalTools, status, input, delayLabel, delayInput, siteCaptions, trackSwitch, cues: null, imported: false, offset: 0, visible: enabled, sentence: '', listeners: [], disposed: false, importGeneration: 0, importTimer: null, settingsOpen: false, dialog: null, dialogReturn: null, lookupGeneration: 0, resumeAfterDialog: false };
    mountCaptionHost(state); mountPortal(state);
    function listen(target, name, fn, options) {
      target.addEventListener(name, fn, options);
      state.listeners.push(() => target.removeEventListener(name, fn, options));
    }
    function updateTrackSwitch(selected) {
      const control = state.captionSource && state.captionSource.getTrackControlState();
      const available = !state.imported && control && control.available;
      trackSwitch.classList.toggle('hidden', !available);
      if (available) {
        const name = selected && (selected.label || selected.language);
        trackSwitch.textContent = name ? 'Switch subtitle track (' + name + ')' : 'Switch subtitle track';
        trackSwitch.title = 'Current subtitle track: ' + (name || 'unknown');
      }
    }
    state.updateTrackSwitch = updateTrackSwitch;
    listen(trackSwitch, 'click', () => state.captionSource.cycleTrack());
    listen(importButton, 'click', () => input.click()); listen(input, 'change', () => loadFile(state));
    listen(delayInput, 'change', () => {
      const value = delayInput.valueAsNumber;
      if (!delayInput.value.trim() || !Number.isFinite(value) || !delayInput.validity.valid) { delayInput.value = String(state.offset); return; }
      state.offset = value;
      if (state.imported) state.importTimer();
    });
    listen(siteCaptions, 'click', () => {
      state.importGeneration++; state.imported = false; state.cues = null; state.offset = 0; delayInput.value = '0';
      delayLabel.classList.add('hidden'); siteCaptions.classList.add('hidden'); updateTrackSwitch(state.captionSource.getSelectedTrack()); state.captionSource.setEnabled(enabled, false); position(state);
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
    listen(window, 'resize', () => position(state)); listen(window, 'scroll', () => { if (state.dialog) layoutDialog(state, state.dialog); }, true);
    listen(document, 'transitionend', () => position(state), true); listen(document, 'animationend', () => position(state), true);
    listen(document, 'fullscreenchange', () => {
      const remount = () => { if (state.disposed) return; mountCaptionHost(state); mountPortal(state); position(state); };
      remount(); setTimeout(remount, 0);
    });
    listen(caption, 'contextmenu', event => { event.preventDefault(); event.stopPropagation(); activeState = state; settings(state, true); });
    const resize = new ResizeObserver(() => position(state)); resize.observe(video); resize.observe(bar); state.resize = resize;
    state.captionSource = SubplayerCaptions.attach(video, (text, secondary) => {
      if (state.disposed || state.imported) return;
      if (text) display(state, text, secondary); else clearCaption(state);
    });
    state.captionSource.setTrackChangeListener(updateTrackSwitch);
    state.captionSource.setSecondaryLanguage(appearance.secondaryLanguage);
    state.captionSource.setEnabled(enabled);
    position(state); states.add(state); return state;
  }
  function applySecondaryAppearance(state) {
    const row = state.caption.querySelectorAll('.caption-row')[1];
    if (row) SubplayerAppearance.applySecondary(row, appearance.secondaryAppearance);
  }
  function animateCaptionRoll(state, previous, growing, shifted) {
    const row = state.caption.firstElementChild;
    const distance = parseFloat(getComputedStyle(row).lineHeight);
    if (!distance || state.video.seeking || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timing = { duration: 150, easing: 'cubic-bezier(.2,.65,.35,1)' };
    if (growing) {
      if (row.scrollTop <= previous.scroll + distance / 2) return;
      // The outgoing line is still in the growing cue, just above its visible area.
      const line = row.firstElementChild;
      line.style.position = 'relative';
      line.animate([{ top: distance + 'px' }, { top: '0px' }], timing);
    } else if (shifted) {
      // Some players replace both lines at once. Keep only the old top line during the slide.
      const outgoing = previous.row;
      outgoing.inert = true;
      outgoing.className = 'outgoing';
      outgoing.style.cssText = 'position:absolute;inset:0 0 auto;height:1lh;overflow:hidden;white-space:pre-line';
      state.caption.append(outgoing);
      outgoing.scrollTop = previous.scroll;
      const slide = outgoing.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }], timing);
      slide.onfinish = slide.oncancel = () => outgoing.remove();
      row.animate([{ transform: 'translateY(' + distance + 'px)', clipPath: 'inset(0 0 1lh)' },
        { transform: 'translateY(0)', clipPath: 'inset(0)' }], timing);
    }
  }
  function display(state, text, secondary = '') {
    if (!state.visible || !enabled) return;
    text = String(text).slice(0, MAX_TEXT); secondary = String(secondary).slice(0, MAX_TEXT);
    const key = text + '\u0000' + secondary;
    if (state.captionText === key && !state.caption.classList.contains('hidden')) return;
    // Only roll a growing cue. A complete static cue may need more than two lines.
    const growing = state.captionText && text.length > state.sentence.length && text.startsWith(state.sentence);
    const rolling = !state.imported && (growing || (state.sentence === text && state.caption.firstElementChild?.classList.contains('rolling')));
    const previousRow = state.captionText && state.caption.firstElementChild;
    const previous = previousRow && { row: previousRow, scroll: previousRow.scrollTop };
    const lastBreak = state.sentence.lastIndexOf('\n');
    const tail = lastBreak >= 0 ? state.sentence.slice(lastBreak + 1).trim() : '';
    const shifted = tail && text !== state.sentence && (text === tail || text.startsWith(tail + '\n') || text.startsWith(tail + ' '));
    state.captionText = key; state.sentence = text; state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected')); state.caption.replaceChildren();
    [text, secondary].filter(Boolean).forEach((sentence, index) => {
      const row = document.createElement('div'); row.className = 'caption-row'; row.dataset.sentence = sentence;
      if (index === 0 && rolling) row.classList.add('rolling');
      if (index === 1) SubplayerAppearance.applySecondary(row, appearance.secondaryAppearance);
      const line = document.createElement('span'); line.className = 'caption-line';
      const dialogue = sentence.replace(/([.!?])\s*([-–—])\s+(?=\S)/g, '$1\n$2 ');
      let tokenOffset = 0;
      for (const token of dialogue.match(/\s+|[^\s]+/g) || []) {
        if (/^\s+$/.test(token)) { line.append(document.createTextNode(token)); continue; }
        const word = button(token); word.className = 'word';
        const offset = sentence.indexOf(token, tokenOffset);
        word.dataset.offset = Math.max(0, offset);
        if (offset >= 0) tokenOffset = offset + token.length;
        const clean = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, '');
        word.addEventListener('click', async event => {
          event.preventDefault(); event.stopPropagation();
          if (Array.from(states).some(other => other.dialog?.classList.contains('panel'))) return;
          const click = state.pendingClick = {};
          const generation = state.lookupGeneration;
          let selected = clean || token;
          let highlight = selected;
          let selectedWords = [word];
          let isPhrase = false, phrasal = false;
          if (event.shiftKey && state.phraseStart && row.contains(state.phraseStart)) {
            let first = state.phraseStart, last = word;
            if (first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_PRECEDING) [first, last] = [last, first];
            const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last); selected = range.toString().trim();
            highlight = selected; selectedWords = Array.from(row.querySelectorAll('.word')).filter(node => range.intersectsNode(node));
            state.phraseStart = null; isPhrase = true;
          } else {
            state.phraseStart = word;
            const neighbor = (node, direction) => {
              const sibling = node[direction + 'Sibling'];
              if (sibling?.nodeType === Node.TEXT_NODE && /^[ \t]*$/.test(sibling.textContent)) {
                const adjacent = sibling[direction + 'Sibling'];
                return adjacent?.nodeType === Node.ELEMENT_NODE && adjacent.classList.contains('word') ? adjacent : null;
              }
              return null;
            };
            const previous = neighbor(word, 'previous');
            const next = neighbor(word, 'next');
            const cleanWord = node => node?.textContent?.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}'’-]+$/gu, '').toLocaleLowerCase('en');
            for (const [first, last] of [[previous, word], [word, next]]) {
              if (!first || !last || !/[a-z]$/i.test(first.textContent) || !/^[a-z]/i.test(last.textContent)) continue;
              const verb = cleanWord(first), particle = cleanWord(last);
              if (!particles.has(particle)) continue;
              let lemma = Array.from(phrasalVerbs).find(([phrase, forms]) => forms.includes(verb) && phrase.endsWith(' ' + particle))?.[0];
              if (!lemma) {
                const preview = await send({ action: 'lookupPreview', word: verb + ' ' + particle, sentence }).catch(() => null);
                if (state.pendingClick !== click || state.lookupGeneration !== generation || !word.isConnected) return;
                lemma = preview?.result?.phrasalLemma;
              }
              if (!lemma) continue;
              selected = lemma; selectedWords = [first, last]; phrasal = true;
              const range = document.createRange(); range.setStartBefore(first); range.setEndAfter(last);
              highlight = range.toString().replace(/^[^a-z]+|[^a-z]+$/gi, '');
              state.phraseStart = null; isPhrase = true;
              break;
            }
          }
          showWord(state, selected, sentence, isPhrase || event.shiftKey, word, highlight, selectedWords, phrasal);
        });
        word.addEventListener('mouseenter', event => { if (event.shiftKey) showWord(state, clean || token, sentence, false, word); });
        line.append(word);
      }
      row.append(line); state.caption.append(row);
    });
    state.phraseStart = null;
    state.caption.classList.remove('hidden'); position(state);
    if (previous && !state.imported && (growing || shifted)) animateCaptionRoll(state, previous, growing, shifted);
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
    if (player.matches('.screen-player')) {
      const laneKeyMatches = state.inoriginalPlayer === player && state.inoriginalWidth === rect.width && state.inoriginalHeight === rect.height;
      if (!laneKeyMatches) {
        state.inoriginalPlayer = player; state.inoriginalWidth = rect.width; state.inoriginalHeight = rect.height; state.inoriginalInset = 0; state.inoriginalProgressInset = 0;
      }
      const rows = player.querySelectorAll('.player-subs .sub-line.sub-en');
      let sourceInset = null;
      for (const row of Array.from(rows).slice(0, 40)) {
        if (row.closest(players) !== player) continue;
        const box = row.getBoundingClientRect();
        if (!box.width || !box.height || box.right <= rect.left || box.left >= rect.right || box.bottom < rect.top + rect.height * .65 || box.bottom > rect.bottom) continue;
        let visible = true;
        for (let node = row; node && node !== player.parentElement; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility !== 'visible') { visible = false; break; }
        }
        if (visible) sourceInset = Math.min(sourceInset ?? Infinity, Math.max(0, rect.bottom - box.bottom));
      }
      if (sourceInset !== null) state.inoriginalInset = sourceInset;
      const tracks = player.querySelectorAll('[role="slider"],[role="progressbar"],[aria-label*="progress" i],[aria-label*="seek" i],.player-progress,.progress-bar,.progress-track');
      let progressInset = null;
      for (const node of Array.from(tracks).slice(0, 40)) {
        if (node.closest(players) !== player) continue;
        const box = node.getBoundingClientRect();
        if (box.width < rect.width * .6 || box.height < 1 || box.height > 16 || box.top < rect.top + rect.height * .75 || box.top >= rect.bottom || box.right <= rect.left || box.left >= rect.right) continue;
        const style = getComputedStyle(node);
        if (style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' && style.borderTopStyle === 'none' && !node.matches('[role="slider"],[role="progressbar"]')) continue;
        let visible = true;
        for (let ancestor = node; ancestor && ancestor !== player.parentElement; ancestor = ancestor.parentElement) {
          const style = getComputedStyle(ancestor);
          if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) { visible = false; break; }
        }
        if (visible) progressInset = Math.max(progressInset ?? 0, rect.bottom - box.top + 6);
      }
      if (progressInset !== null) state.inoriginalProgressInset = progressInset;
      let sourceBottomInset = state.inoriginalInset;
      const secondaryRow = state.caption.classList.contains('hidden') ? null : state.caption.querySelector('.caption-row:nth-child(2)');
      if (secondaryRow) sourceBottomInset = Math.max(0, sourceBottomInset - secondaryRow.getBoundingClientRect().height);
      inset = Math.max(inset, sourceBottomInset, state.inoriginalProgressInset);
    }
    const controls = player.querySelectorAll('.ytp-chrome-bottom,.vjs-control-bar,.jw-controlbar,.plyr__controls,.shaka-controls-container,.dplayer-controller,.player-controls,[role="slider"],[aria-label*="seek" i],input[type="range"]');
    for (const control of Array.from(controls).slice(0, 40)) {
      if (control.closest(players) !== player) continue;
      const box = control.getBoundingClientRect();
      if (player.matches('.screen-player') && (box.height > rect.height * .25 || box.top < rect.top + rect.height * .75)) continue;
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
    mountCaptionHost(state);
    const rect = state.video.getBoundingClientRect();
    const parent = state.mountParent, parentRect = parent.getBoundingClientRect();
    const scaleX = parent.offsetWidth ? parentRect.width / parent.offsetWidth : 1;
    const scaleY = parent.offsetHeight ? parentRect.height / parent.offsetHeight : 1;
    const sx = scaleX || 1, sy = scaleY || 1;
    const width = rect.width / sx, height = rect.height / sy;
    const px = value => Math.round(value * 1000) / 1000 + 'px';
    state.host.style.display = state.visible && enabled && rect.width && rect.height && document.fullscreenElement !== state.video ? 'block' : 'none';
    state.host.style.left = px((rect.left - parentRect.left) / sx - parent.clientLeft + parent.scrollLeft);
    state.host.style.top = px((rect.top - parentRect.top) / sy - parent.clientTop + parent.scrollTop);
    state.host.style.width = px(width); state.host.style.height = px(height);
    state.root.style.left = '0px'; state.root.style.top = '0px';
    state.root.style.width = px(width); state.root.style.height = px(height);
    const leftInset = Math.max(0, appearance.leftOffset || 0);
    const rightInset = Math.max(0, appearance.rightOffset || 0);
    if (!leftInset && !rightInset) {
      state.caption.style.width = appearance.width + '%';
      state.caption.style.left = (100 - appearance.width) / 2 + '%';
      state.caption.style.right = '';
      state.caption.style.maxWidth = '';
    } else {
      const boundedLeft = Math.min(leftInset, width);
      const boundedRight = Math.min(rightInset, Math.max(0, width - boundedLeft));
      const available = Math.max(0, width - boundedLeft - boundedRight);
      const renderedWidth = available * appearance.width / 100;
      const free = available - renderedWidth;
      state.caption.style.width = px(renderedWidth);
      state.caption.style.left = px(boundedLeft + free / 2);
      state.caption.style.right = px(boundedRight + free / 2);
      state.caption.style.maxWidth = '';
    }
    const primary = state.caption.firstElementChild;
    if (primary?.classList.contains('rolling')) {
      // Use actual line positions, including fractional scaling and inline button metrics.
      const lines = primary.firstElementChild.getClientRects();
      primary.scrollTop = lines.length > 2 ? (lines[lines.length - 2].top - lines[0].top) / sy : 0;
    }
    state.bar.style.maxWidth = Math.max(0, width - 8) + 'px';
    state.bar.style.maxHeight = Math.max(0, height - 8) + 'px';
    const toolbarHeight = state.settingsOpen ? state.bar.getBoundingClientRect().height / sy + 12 : 0;
    const space = Math.max(0, height - state.caption.getBoundingClientRect().height / sy);
    state.caption.style.top = appearance.alignment === 'top' ? Math.min(space, appearance.topOffset) + 'px' : '';
    state.caption.style.bottom = appearance.alignment === 'bottom' ? Math.min(space, Math.max(toolbarHeight, appearance.bottomOffset, controlInset(state, rect) / sy)) + 'px' : '';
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
      state.delayLabel.classList.remove('hidden'); state.siteCaptions.classList.remove('hidden'); state.updateTrackSwitch(state.captionSource.getSelectedTrack());
      enabled = true;
      if (!state.importTimer) state.importTimer = () => {
        if (state.disposed || !state.imported) return;
        const cuesNow = SubplayerSubtitles.activeAt(state.cues, state.video.currentTime - state.offset);
        if (cuesNow.length) display(state, cuesNow.map(cue => cue.text).join(' ')); else clearCaption(state);
      };
      setStatus(state, 'Imported ' + cues.length + ' cues'); refreshAll();
    } catch (_) { if (!state.disposed && generation === state.importGeneration) setStatus(state, 'Could not read subtitle file'); }
  }
  function audioClip(state, word, captionText, wordOffset = -1) {
    const video = state.video, now = video.currentTime || 0;
    const offset = state.imported ? state.offset : 0;
    const maximum = Number.isFinite(video.duration) ? video.duration : Infinity;
    const normalize = text => text.replace(/\s+/g, ' ').trim().toLowerCase();
    const source = normalize(captionText), anchor = normalize(word);
    const sourceOffset = wordOffset >= 0 ? captionText.slice(0, wordOffset).replace(/\s+/g, ' ').trimStart().length : 0;
    const sourceAt = source.indexOf(anchor, sourceOffset);
    function nearestMatch(items, time, delay = 0, window = null) {
      let best = null;
      items.forEach((item, index) => {
        if (window && (item.start + delay >= window.end || item.end + delay <= window.start)) return;
        const text = normalize(item.text);
        for (let at = text.indexOf(anchor); anchor && at >= 0; at = text.indexOf(anchor, at + 1)) {
          if (/[\p{L}\p{N}]['’-]?$/u.test(text.slice(Math.max(0, at - 3), at)) || /^['’-]?[\p{L}\p{N}]/u.test(text.slice(at + anchor.length, at + anchor.length + 3))) continue;
          let before = 0, after = 0;
          while (before < 80 && at > before && sourceAt > before && text[at - before - 1] === source[sourceAt - before - 1]) before++;
          while (after < 80 && at + anchor.length + after < text.length && sourceAt + anchor.length + after < source.length && text[at + anchor.length + after] === source[sourceAt + anchor.length + after]) after++;
          const score = text === source && at === sourceAt ? Infinity : before + after;
          const distance = Math.max(item.start + delay - time, time - item.end - delay, 0);
          if (!best || score > best.score || score === best.score && distance < best.distance) best = { item, index, at, text, score, distance };
        }
      });
      return best;
    }
    let cues = state.imported ? state.cues : state.captionSource.getSelectedCues();
    const captionWindow = { start: Math.max(0, now - 2), end: Math.min(maximum, now + 2) };
    let cueMatch = nearestMatch(SubplayerSubtitles.activeAt(cues, now - offset), now, offset) || nearestMatch(cues, now, offset, captionWindow);
    if (!cueMatch && captionText.trim() && (!cues.length || now < cues.at(-1).end + offset + .5)) {
      cues = [{ start: captionWindow.start - offset, end: captionWindow.end - offset, text: captionText, estimated: true }];
      cueMatch = nearestMatch(cues, now, offset);
    }
    const sentences = SubplayerSubtitles.sentences(cues).map(item => ({
      start: Math.max(0, item.start + offset), end: Math.min(maximum, item.end + offset), text: item.text, estimated: item.estimated
    })).filter(item => item.end > item.start);
    const estimated = cues.some(cue => cue.estimated) || sentences.some(sentence => sentence.estimated);
    const hasCues = sentences.length > 0 && now < sentences.at(-1).end + .5;
    const selectedCue = cueMatch?.item;
    const fraction = cueMatch ? Math.min(.999, (cueMatch.at + anchor.length / 2) / cueMatch.text.length) : .5;
    let wordTime = Math.max(0, Math.min(maximum, selectedCue && hasCues ? selectedCue.start + offset + (selectedCue.end - selectedCue.start) * fraction : now));
    const sentenceMatch = hasCues ? nearestMatch(sentences, wordTime, 0, selectedCue ? { start: selectedCue.start + offset, end: selectedCue.end + offset } : captionWindow) : null;
    const firstSentence = sentenceMatch ? sentenceMatch.index : -1;
    if (sentenceMatch && (wordTime < sentenceMatch.item.start || wordTime > sentenceMatch.item.end)) {
      wordTime = sentenceMatch.item.start + (sentenceMatch.at + anchor.length / 2) / sentenceMatch.text.length * (sentenceMatch.item.end - sentenceMatch.item.start);
    }
    let start = Math.max(0, wordTime - 2.5), end = Math.min(maximum, wordTime + 2.5);
    if (firstSentence >= 0) {
      const sentence = sentences[firstSentence];
      start = Math.max(start, sentence.start); end = Math.min(end, sentence.end);
      if (selectedCue && !sentence.estimated && !/[.!?…。！？]/.test(sentence.text) && sentence.text !== selectedCue.text.trim()) {
        start = Math.max(start, selectedCue.start + offset); end = Math.min(end, selectedCue.end + offset);
      }
    }
    if (!hasCues) { start = Math.max(0, Math.min(start, maximum - .1)); end = Math.min(maximum, Math.max(start + .1, end)); }
    const rangeStart = hasCues ? (Number.isFinite(maximum) && maximum > 0 ? 0 : Math.max(0, sentences[0].start - 15)) : Math.max(0, start - 15);
    const rangeEnd = hasCues ? (Number.isFinite(maximum) && maximum > 0 ? maximum : sentences.at(-1).end + 15) : Math.min(maximum, end + 15);
    const viewWidth = Math.min(rangeEnd - rangeStart, Math.max(rangeEnd - rangeStart > 16 ? 12 : 0, end - start + 4));
    const center = (start + end) / 2;
    let viewStart = Math.max(rangeStart, Math.min(center - viewWidth / 2, rangeEnd - viewWidth));
    let viewEnd = viewStart + viewWidth;
    const node = document.createElement('div'); node.className = 'audio-clip'; node.append(sectionTitle('Video audio'));
    const text = document.createElement('div'), range = document.createElement('div'), hints = document.createElement('div'), markers = document.createElement('div');
    text.className = 'audio-range-text'; range.className = 'audio-range'; range.setAttribute('aria-label', 'Audio range'); hints.className = 'audio-range-hints'; markers.className = 'audio-markers';
    const inputs = ['start', 'end'].map(name => {
      const input = document.createElement('input'); input.type = 'range'; input.min = String(viewStart); input.max = String(viewEnd); input.step = 'any'; input.value = String(name === 'start' ? start : end); input.className = 'audio-range-' + name; input.setAttribute('aria-label', 'Audio ' + name); range.append(input); return input;
    });
    let clip, selectedSentence = firstSentence >= 0 ? sentences[firstSentence].text : captionText;
    if (selectedCue && firstSentence >= 0 && !sentences[firstSentence].estimated && !/[.!?…。！？]/.test(selectedSentence) && selectedSentence !== selectedCue.text.trim()) selectedSentence = selectedCue.text.trim();
    function updateRange() {
      const low = Number(inputs[0].value), high = Number(inputs[1].value), span = viewEnd - viewStart || 1;
      text.textContent = 'Range: ' + low.toFixed(3) + '–' + high.toFixed(3) + ' s';
      range.style.setProperty('--start', ((low - viewStart) / span * 100) + '%'); range.style.setProperty('--end', ((high - viewStart) / span * 100) + '%');
      hints.textContent = 'Start: ' + low.toFixed(3) + ' s   End: ' + high.toFixed(3) + ' s';
      markers.querySelectorAll('button').forEach(button => button.classList.toggle('selected', sentences[Number(button.dataset.index)].start < high && sentences[Number(button.dataset.index)].end > low));
    }
    function renderMarkers() {
      markers.replaceChildren();
      let previousPosition = -1, previousRow = 0;
      sentences.forEach((sentence, index) => {
        if (sentence.start < viewStart || sentence.start > viewEnd || markers.childElementCount >= 100) return;
        const marker = button(''), label = document.createElement('span');
        label.className = 'audio-marker-label'; label.textContent = sentence.text; marker.append(label);
        const position = (sentence.start - viewStart) / (viewEnd - viewStart || 1);
        const row = position - previousPosition < .25 ? 1 - previousRow : 0;
        previousPosition = position; previousRow = row;
        marker.title = sentence.text; marker.setAttribute('aria-label', sentence.text); marker.className = 'audio-marker'; marker.dataset.index = String(index);
        marker.classList.toggle('near-start', position < .2); marker.classList.toggle('near-end', position > .8);
        marker.classList.toggle('staggered', row === 1);
        marker.style.left = (position * 100) + '%';
        marker.addEventListener('click', () => {
          if (sentence.start < viewStart || sentence.end > viewEnd) setView(sentence.start, sentence.end);
          inputs[0].value = String(sentence.start); inputs[1].value = String(sentence.end);
          selectedSentence = sentence.text; clip.sentence = selectedSentence;
          if (clip.onSentenceChange) clip.onSentenceChange(selectedSentence);
          updateRange(); invalidate();
        });
        markers.append(marker);
      });
      updateRange();
    }
    function setView(low, high) {
      if (low < viewStart || high > viewEnd) {
        const width = Math.min(rangeEnd - rangeStart, Math.max(viewEnd - viewStart, high - low + 2));
        viewStart = Math.max(rangeStart, Math.min((low + high - width) / 2, rangeEnd - width)); viewEnd = viewStart + width;
      }
      inputs.forEach(input => { input.min = String(viewStart); input.max = String(viewEnd); });
      renderMarkers();
    }
    function sentenceIndexAt(value, endHandle) {
      const index = sentences.findIndex(sentence => endHandle ? sentence.start < value && value <= sentence.end : sentence.start <= value && value < sentence.end);
      if (index >= 0) return index;
      return sentences.reduce((best, sentence, current) => {
        const distance = value < sentence.start ? sentence.start - value : value > sentence.end ? value - sentence.end : 0;
        const bestSentence = sentences[best];
        const bestDistance = value < bestSentence.start ? bestSentence.start - value : value > bestSentence.end ? value - bestSentence.end : 0;
        return distance < bestDistance ? current : best;
      }, 0);
    }
    function applySentenceRange(changed) {
      let low = Number(inputs[0].value), high = Number(inputs[1].value);
      if (high - low < .1) {
        if (changed) { low = Math.max(rangeStart, Math.min(low, rangeEnd - .1)); high = Math.min(rangeEnd, low + .1); }
        else { high = Math.min(rangeEnd, Math.max(high, rangeStart + .1)); low = Math.max(rangeStart, high - .1); }
        inputs[0].value = String(low); inputs[1].value = String(high);
      }
      if (!hasCues) { updateRange(); invalidate(); return; }
      setView(low, high);
      let selected = sentences.filter(sentence => sentence.start < high && sentence.end > low);
      if (!selected.length) selected = [sentences[sentenceIndexAt(changed ? high : low, changed === 1)]];
      selectedSentence = selected.map(sentence => sentence.text).join(' ');
      if (clip) { clip.sentence = selectedSentence; if (clip.onSentenceChange) clip.onSentenceChange(selectedSentence); }
      updateRange(); invalidate();
    }
    inputs[0].addEventListener('input', () => applySentenceRange(0));
    inputs[1].addEventListener('input', () => applySentenceRange(1));
    inputs.forEach((input, changed) => input.addEventListener('keydown', event => {
      if (!hasCues) return;
      let delta;
      switch (event.key) {
        case 'ArrowLeft': case 'ArrowDown': delta = -1; break;
        case 'ArrowRight': case 'ArrowUp': delta = 1; break;
        case 'PageDown': delta = -10; break;
        case 'PageUp': delta = 10; break;
        case 'Home': delta = -sentences.length; break;
        case 'End': delta = sentences.length; break;
        default: return;
      }
      event.preventDefault();
      const first = sentenceIndexAt(Number(inputs[0].value), false);
      const last = sentenceIndexAt(Number(inputs[1].value), true);
      const index = changed ? Math.max(first, Math.min(sentences.length - 1, last + delta)) : Math.max(0, Math.min(last, first + delta));
      const boundary = changed ? sentences[index].end : sentences[index].start;
      if (Number(input.value) === boundary) return;
      setView(Math.min(sentences[index].start, Number(inputs[0].value)), Math.max(sentences[index].end, Number(inputs[1].value)));
      input.value = String(boundary);
      applySentenceRange(changed);
    }));
    const timeline = document.createElement('div'), track = document.createElement('div'), zoom = document.createElement('div');
    timeline.className = 'audio-timeline'; track.className = 'audio-timeline-track'; zoom.className = 'audio-zoom';
    const zoomIn = button('+'), zoomOut = button('−'); zoomIn.setAttribute('aria-label', 'Zoom in'); zoomOut.setAttribute('aria-label', 'Zoom out');
    zoom.append(zoomIn, zoomOut); track.append(range, markers); timeline.append(track, zoom);
    function changeZoom(scale) {
      const low = Number(inputs[0].value), high = Number(inputs[1].value);
      const width = Math.min(rangeEnd - rangeStart, Math.max(high - low + .5, (viewEnd - viewStart) * scale));
      const center = (low + high) / 2;
      viewStart = Math.max(rangeStart, Math.min(center - width / 2, rangeEnd - width)); viewEnd = viewStart + width;
      inputs.forEach(input => { input.min = String(viewStart); input.max = String(viewEnd); });
      renderMarkers();
    }
    zoomIn.addEventListener('click', () => changeZoom(.5)); zoomOut.addEventListener('click', () => changeZoom(2));
    const note = document.createElement('div'); note.className = 'audio-note';
    if (estimated) note.textContent = 'Estimated timing — available subtitle text only';
    renderMarkers(); node.append(text, timeline, hints, note);
    const replay = button('Replay segment'), record = button('Record'), download = button('Download audio');
    const actions = document.createElement('div'); actions.className = 'audio-actions'; actions.append(replay, record, download);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status'); node.append(actions, message);
    const mime = 'audio/webm;codecs=opus';
    const supported = !!(video.captureStream || video.mozCaptureStream) && typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime) && video.readyState > 0;
    clip = { node, data: '', busy: false, required: supported, sentence: selectedSentence, onSentenceChange: null, dispose };
    let url = '', audio = null, cancel = null, disposed = false;
    function valid() { return Number(inputs[1].value) > Number(inputs[0].value) && Number(inputs[1].value) - Number(inputs[0].value) <= 30; }
    function updateButtons() { record.disabled = !supported || clip.busy || !valid(); replay.disabled = clip.busy || !valid(); download.disabled = !clip.data || clip.busy; inputs.forEach(input => { input.disabled = clip.busy; }); }
    function clearRecording() {
      clip.data = ''; if (audio) { audio.pause(); audio = null; }
      if (url) { URL.revokeObjectURL(url); url = ''; }
    }
    function invalidate() {
      clearRecording(); clip.required = true; record.textContent = 'Record again';
      message.textContent = valid() ? 'Range changed — record again before exporting' : 'Choose a range longer than 0 and no longer than 30 seconds'; updateButtons();
    }
    async function run(recording) {
      if (clip.busy || !valid()) return;
      if (audio) audio.pause();
      if (!recording && url) {
        const selectedDuration = Number(inputs[1].value) - Number(inputs[0].value);
        audio = new Audio(url);
        audio.addEventListener('timeupdate', () => {
          if (audio && audio.currentTime >= selectedDuration) { audio.pause(); message.textContent = 'Segment finished'; }
        });
        audio.play().catch(error => { if (!disposed) message.textContent = 'Replay failed: ' + error.message; }); return;
      }
      clip.busy = true; updateButtons(); message.textContent = recording ? 'Recording…' : 'Playing segment…';
      const previousTime = video.currentTime, previousRate = video.playbackRate;
      let stream = null, recorder = null, interval = null, timeout = null, seekTimeout = null, seekDone = null, checkEnd = null, failed = false, finished = false;
      const chunks = []; let bytes = 0;
      function cleanup() {
        clearInterval(interval); clearTimeout(timeout); clearTimeout(seekTimeout); video.removeEventListener('seeked', seekDone); video.removeEventListener('timeupdate', checkEnd);
        if (stream) stream.getTracks().forEach(track => track.stop());
        video.pause(); video.playbackRate = previousRate;
        try { video.currentTime = previousTime; } catch (_) { }
        if (cancel === stop) cancel = null;
      }
      function stop(error) {
        if (finished) return;
        finished = true; failed = !!error;
        if (error && !disposed) message.textContent = error;
        if (recorder && recorder.state !== 'inactive') { video.pause(); recorder.stop(); }
        cleanup();
        if (!recording || !recorder || failed) { clip.busy = false; updateButtons(); }
        if (!recording && !error && !disposed) message.textContent = 'Segment finished';
      }
      cancel = stop;
      try {
        video.pause(); video.playbackRate = 1;
        const selectedStart = Number(inputs[0].value), selectedEnd = Number(inputs[1].value);
        const duration = selectedEnd - selectedStart;
        // Firefox capture can include a decoder preroll and run ahead of the video clock.
        const firefoxCapture = recording && typeof video.mozCaptureStream === 'function';
        const captureStart = firefoxCapture && selectedStart > 0 ? selectedStart + Math.min(.01, duration / 10) : selectedStart;
        if (Math.abs(video.currentTime - captureStart) > .001) await new Promise((resolve, reject) => {
          seekDone = () => { clearTimeout(seekTimeout); resolve(); };
          video.addEventListener('seeked', seekDone, { once: true });
          seekTimeout = setTimeout(() => reject(new Error('Video seek timed out')), 5000); video.currentTime = captureStart;
        });
        if (disposed || finished) return;
        let deadline = Infinity;
        if (!recording) await video.play();
        if (disposed || finished) return;
        if (recording) {
          clearRecording(); clip.required = true;
          const captureMethods = [video.captureStream, video.mozCaptureStream].filter((method, index, all) => typeof method === 'function' && all.indexOf(method) === index);
          let tracks = [];
          for (const capture of captureMethods) {
            let candidate;
            try { candidate = capture.call(video); } catch (_) { continue; }
            const candidateTracks = candidate.getAudioTracks().filter(track => track.readyState === 'live');
            if (candidateTracks.length) { stream = candidate; tracks = candidateTracks; break; }
            candidate.getTracks().forEach(track => track.stop());
          }
          if (!tracks.length) throw new Error('Video audio capture unavailable (no accessible audio track)');
          recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, audioBitsPerSecond: 64000 });
          recorder.addEventListener('dataavailable', event => {
            bytes += event.data.size;
            if (bytes > 498000) { stop('Audio exceeds the export size limit; choose a shorter range'); return; }
            if (!failed && event.data.size) chunks.push(event.data);
          });
          recorder.addEventListener('error', () => stop('Video audio recording failed'));
          recorder.addEventListener('stop', async () => {
            if (failed || disposed) return;
            try {
              const recording = new Blob(chunks, { type: mime });
              if (!recording.size) throw new Error('No audio was recorded');
              const media = new Uint8Array(await recording.arrayBuffer());
              function vint(at, identifier = false) {
                let length = 1, mask = 128;
                while (length <= 8 && !(media[at] & mask)) { length++; mask >>= 1; }
                if (length > 8 || at + length > media.length) throw new Error('Invalid recorded WebM');
                let value = identifier ? media[at] : media[at] & (mask - 1);
                for (let i = 1; i < length; i++) value = value * 256 + media[at + i];
                return { length, value };
              }
              function markKeyframes(start, end) {
                for (let at = start; at < end;) {
                  const id = vint(at, true), size = vint(at + id.length);
                  const payload = at + id.length + size.length, next = Math.min(end, payload + size.value);
                  if (payload > end) throw new Error('Invalid recorded WebM');
                  if (id.value === 0x18538067 || id.value === 0x1f43b675) markKeyframes(payload, next);
                  else if (id.value === 0xa3) {
                    const flags = payload + vint(payload).length + 2;
                    if (flags >= next) throw new Error('Invalid recorded WebM');
                    // Firefox omits audio keyframe flags; mpv then skips the first cluster in Anki.
                    media[flags] |= 0x80;
                  }
                  at = next;
                }
              }
              markKeyframes(0, media.length);
              const blob = new Blob([media], { type: mime });
              const data = await new Promise((resolve, reject) => {
                const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(new Error('Could not read recorded audio')); reader.readAsDataURL(blob);
              });
              if (disposed) return;
              if (data.length > 650 * 1024) throw new Error('Audio exceeds the export size limit; choose a shorter range');
              clip.data = data; clip.required = false; url = URL.createObjectURL(blob); record.textContent = 'Record again'; message.textContent = 'Recorded — ready to export';
            } catch (error) { if (!disposed) message.textContent = error.message; }
            finally { clip.busy = false; updateButtons(); }
          });
          recorder.start(250);
          if (firefoxCapture) deadline = performance.now() + duration * 1000 - Math.min(30, duration * 100);
          await video.play();
          if (disposed || finished) return;
        }
        checkEnd = () => {
          if (video.currentTime >= selectedEnd || (performance.now() >= deadline && video.currentTime >= selectedEnd - .08)) stop();
          else if (video.ended || video.paused) stop('Playback stopped before the end; record again');
        };
        video.addEventListener('timeupdate', checkEnd);
        interval = setInterval(checkEnd, 10);
        timeout = setTimeout(() => stop('Playback timed out; try a shorter range'), 35000);
      } catch (error) { stop('Video audio unavailable: ' + (error.message || error)); }
    }
    function dispose() { disposed = true; if (cancel) cancel('Cancelled'); clearRecording(); }
    record.addEventListener('click', () => run(true)); replay.addEventListener('click', () => run(false));
    download.addEventListener('click', () => {
      if (!url || clip.busy) return;
      const link = document.createElement('a'); link.href = url; link.download = 'subplayer-audio.webm'; node.append(link); link.click(); link.remove();
    });
    message.textContent = supported ? 'Record the selected range before exporting (up to 30 seconds)' : 'Video audio recording is unavailable in this browser or video';
    updateButtons(); return clip;
  }
  function dialogKeys(state, event) {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); closeDialog(state); return; }
    if (event.key !== 'Tab') return;
    const items = Array.from(state.dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),summary'));
    const first = items[0], last = items[items.length - 1], focused = state.tools.getRootNode().activeElement;
    if (!first) { event.preventDefault(); return; }
    const close = state.dialog.querySelector('.close');
    if (event.shiftKey && focused === state.dialog) { event.preventDefault(); (close || last).focus(); }
    else if (event.shiftKey && focused === first) { event.preventDefault(); last.focus(); }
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
    if (state.audioClip) { state.audioClip.dispose(); state.audioClip = null; }
    state.lookupGeneration++; state.dialog.remove(); state.dialog = null;
    state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected'));
    if (state.dialogReturn && state.dialogReturn.isConnected) state.dialogReturn.focus();
    state.dialogReturn = null;
    if (state.resumeAfterDialog) {
      state.resumeAfterDialog = false;
      if (!state.disposed) {
        try { Promise.resolve(state.video.play()).catch(() => { }); } catch (_) { }
      }
    }
  }
  function layoutDialog(state, dialog) {
    const portalRect = state.portal.getBoundingClientRect();
    const scaleX = state.portal.offsetWidth ? portalRect.width / state.portal.offsetWidth : 1;
    const scaleY = state.portal.offsetHeight ? portalRect.height / state.portal.offsetHeight : 1;
    const sx = scaleX || 1, sy = scaleY || 1;
    const width = Math.min(dialog.classList.contains('panel') ? 480 : 460, window.innerWidth - 24);
    dialog.style.width = width / sx + 'px';
    const rect = state.caption.getBoundingClientRect();
    const above = rect.top - 26, below = window.innerHeight - rect.bottom - 26;
    if (dialog.classList.contains('menu')) {
      const available = Math.max(above, below);
      dialog.style.maxHeight = available >= 120 ? Math.min(available, window.innerHeight - 24) / sy + 'px' : '';
    }
    const height = dialog.getBoundingClientRect().height;
    let left = rect.left + (rect.width - width) / 2;
    let top = rect.top - height - 14;
    if (top < 12 && rect.bottom + height + 26 <= window.innerHeight) top = rect.bottom + 14;
    if (dialog.classList.contains('panel')) { left = (window.innerWidth - width) / 2; top = (window.innerHeight - height) / 2; }
    dialog.style.left = (Math.max(12, Math.min(window.innerWidth - width - 12, left)) - portalRect.left) / sx + 'px';
    dialog.style.top = (Math.max(12, Math.min(window.innerHeight - height - 12, top)) - portalRect.top) / sy + 'px';
  }
  function sectionTitle(text) {
    const title = document.createElement('h3'); title.className = 'section-title'; title.textContent = text; return title;
  }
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
    activeState = state;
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
    const context = Object.freeze({ word: String(word).slice(0, MAX_TEXT), sentence: contextSentence.slice(0, MAX_TEXT), phrase: !!phrase });
    const menu = document.createElement('section'); menu.className = 'menu'; menu.setAttribute('aria-label', 'Dictionary');
    const title = document.createElement('h2'); title.textContent = 'Dictionary';
    const hero = document.createElement('div'); hero.className = 'hero';
    const term = document.createElement('span'); term.className = 'term'; term.textContent = context.word;
    const anki = button('+ Anki'), close = button('×'); anki.classList.add('anki'); close.classList.add('close'); close.setAttribute('aria-label', 'Close');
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
  function openPanel(state, context, result, lookup) {
    state.lookupGeneration++;
    const panel = document.createElement('form'); panel.className = 'panel'; panel.setAttribute('aria-label', 'Anki Export');
    const title = document.createElement('h2'); title.textContent = 'Anki Export'; panel.append(title);
    const values = { word: context.word, translation: result.translation || '', sentence: state.audioClip?.sentence || context.sentence, definition: result.definition || '', sentenceTranslation: result.sentenceTranslation || '', source: document.title || location.hostname, url: location.href, tags: '' };
    const fields = {}, edited = new Set(), manuallySized = new WeakSet();
    const maxTextareaHeight = Math.min(240, Math.max(64, Math.floor(window.innerHeight * 0.3)));
    const fitTextarea = input => {
      if (manuallySized.has(input)) return;
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight + 2, maxTextareaHeight) + 'px';
    };
    const extra = document.createElement('details'), summary = document.createElement('summary');
    extra.className = 'extra-fields'; summary.textContent = 'Additional fields'; extra.append(summary);
    extra.addEventListener('toggle', () => {
      if (extra.open) extra.querySelectorAll('textarea').forEach(fitTextarea);
      layoutDialog(state, panel);
    });
    for (const name of Object.keys(values)) {
      const label = document.createElement('label'); label.textContent = name; label.dataset.field = name;
      const input = document.createElement(['sentence', 'definition', 'translation', 'sentenceTranslation'].includes(name) ? 'textarea' : 'input');
      input.name = name; input.value = String(values[name]).slice(0, MAX_TEXT); label.append(input);
      if (input.tagName === 'TEXTAREA') {
        input.rows = 1;
        input.addEventListener('pointerdown', () => manuallySized.add(input), { once: true });
      }
      (['definition', 'source', 'url', 'tags'].includes(name) ? extra : panel).append(label); fields[name] = input;
      input.addEventListener('input', () => edited.add(name));
    }
    const picture = document.createElement('input'); picture.type = 'checkbox'; picture.checked = true;
    const pictureLabel = document.createElement('label'); pictureLabel.className = 'picture-option'; pictureLabel.append(picture, document.createTextNode('Attach screenshot (if available)')); panel.append(pictureLabel);
    const message = document.createElement('div'); message.className = 'message'; message.setAttribute('role', 'status');
    const actions = document.createElement('div'); actions.className = 'actions';
    const save = button('Export'), cancel = button('Cancel'); save.type = 'submit'; save.classList.add('primary');
    const clip = state.audioClip;
    let translationGeneration = 0, translatedSentence = context.sentence, translationTimer;
    clip.onSentenceChange = sentence => {
      fields.sentence.value = sentence.slice(0, MAX_TEXT); edited.add('sentence'); fitTextarea(fields.sentence);
      if (sentence === translatedSentence) return;
      translatedSentence = sentence; fields.sentenceTranslation.value = ''; edited.delete('sentenceTranslation');
      clearTimeout(translationTimer);
      const generation = ++translationGeneration;
      translationTimer = setTimeout(() => {
        if (state.disposed || state.dialog !== panel || generation !== translationGeneration) return;
        send({ action: 'lookup', word: context.word, sentence }).then(response => {
          if (state.disposed || state.dialog !== panel || generation !== translationGeneration) return;
          if (response?.ok && response.result?.sentenceTranslation) {
            if (!edited.has('sentenceTranslation')) {
              fields.sentenceTranslation.value = String(response.result.sentenceTranslation).slice(0, MAX_TEXT);
              fitTextarea(fields.sentenceTranslation);
            }
          } else message.textContent = 'Sentence translation unavailable; edit manually';
        }).catch(() => {
          if (!state.disposed && state.dialog === panel && generation === translationGeneration) message.textContent = 'Sentence translation unavailable; edit manually';
        });
      }, 160);
    };
    cancel.addEventListener('click', () => closeDialog(state));
    actions.append(cancel, save); panel.append(clip.node, extra, message, actions); mountDialog(state, panel);
    Object.values(fields).filter(input => input.tagName === 'TEXTAREA' && !extra.contains(input)).forEach(fitTextarea);
    layoutDialog(state, panel);
    fields.sentence.focus();
    if (clip.sentence !== context.sentence) clip.onSentenceChange(clip.sentence);
    lookup.then(response => {
      if (state.disposed || state.dialog !== panel || save.disabled) return;
      const found = response && response.ok && response.result;
      if (!found || typeof found !== 'object') { message.textContent = response && response.error || 'Lookup failed; fields can be edited manually'; return; }
      for (const name of ['definition', 'translation']) {
        if (!edited.has(name) && found[name]) {
          fields[name].value = String(found[name]).slice(0, MAX_TEXT);
          if (fields[name].tagName === 'TEXTAREA' && !extra.contains(fields[name])) fitTextarea(fields[name]);
        }
      }
      if (!translationGeneration && !edited.has('sentenceTranslation') && found.sentenceTranslation) {
        fields.sentenceTranslation.value = String(found.sentenceTranslation).slice(0, MAX_TEXT);
        fitTextarea(fields.sentenceTranslation);
      }
      if (found.warning) message.textContent = 'Warning: ' + String(found.warning).slice(0, MAX_TEXT);
      layoutDialog(state, panel);
    }).catch(error => {
      if (!state.disposed && state.dialog === panel && !save.disabled) message.textContent = String(error.message || error).slice(0, MAX_TEXT);
    });
    panel.addEventListener('submit', async event => {
      event.preventDefault();
      if (clip.busy || clip.required) { message.textContent = clip.busy ? 'Wait for the audio segment to finish' : 'Record the selected audio range before exporting'; return; }
      save.disabled = true; message.textContent = 'Exporting…';
      const data = { action: 'export' };
      if (clip.data) data.videoAudio = clip.data;
      for (const name of Object.keys(fields)) data[name] = fields[name].value.slice(0, MAX_TEXT);
      data.tags = fields.tags.value.split(',').map(tag => tag.trim()).filter(Boolean);
      if (picture.checked) {
        const image = screenshot(state.video, fields.sentence.value, fields.word.value, state.caption);
        if (!image) { message.textContent = 'Screenshot unavailable; export was not sent'; save.disabled = false; return; }
        data.picture = image;
      }
      try {
        const response = await send(data);
        if (state.disposed || state.dialog !== panel) return;
        message.textContent = response && response.ok ? 'Exported' : response && response.error || 'Export failed'; setStatus(state, message.textContent);
        if (response && response.ok) closeDialog(state);
      } catch (error) { if (state.dialog === panel) message.textContent = String(error.message || error).slice(0, MAX_TEXT); }
      finally { if (state.dialog === panel) save.disabled = false; }
    });
  }
  function send(message) {
    try { const api = typeof browser !== 'undefined' ? browser : chrome; return Promise.resolve(api.runtime.sendMessage(message)); }
    catch (error) { return Promise.reject(error); }
  }
  // Renders a partially streamed JSON answer as readable text; null while nothing usable arrived.
  function liveTranslation(content) {
    if (typeof content !== 'string' || !content.trim()) return null;
    const trimmed = content.replace(/^\s*```(?:json)?\s*\n?/, '').replace(/\s*```\s*$/, '').trim();
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.sentenceTranslation === 'string' && parsed.sentenceTranslation.trim()) {
        return { sentenceTranslation: parsed.sentenceTranslation, alignedSentence: typeof parsed.alignedSentence === 'string' ? parsed.alignedSentence : '' };
      }
    } catch { /* JSON is still incomplete */ }
    const match = /"sentenceTranslation"\s*:\s*"((?:[^"\\]|\\.)*)("?)/.exec(trimmed);
    if (match && match[1]) {
      const value = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, ' ');
      if (value.trim()) return { sentenceTranslation: value, alignedSentence: '' };
    }
    return null;
  }
  // Prefers a streaming port when the runtime supports it; falls back to sendMessage (one-shot) otherwise.
  function requestRetranslate(payload, onPartial) {
    const api = typeof browser !== 'undefined' ? browser : chrome;
    if (typeof api.runtime.connect === 'function') {
      return new Promise(resolve => {
        let port, settled = false;
        try { port = api.runtime.connect({ name: 'subplayer-retranslate' }); }
        catch { resolve(send(payload)); return; }
        port.onMessage.addListener(event => {
          if (settled) return;
          if (event && event.ok && event.partial) { if (onPartial) onPartial(event.partial); return; }
          settled = true;
          if (event && event.ok && event.result) resolve({ ok: true, result: event.result });
          else resolve({ ok: false, error: event && event.error || 'Retranslation failed' });
        });
        port.onDisconnect.addListener(() => { if (!settled) { settled = true; resolve({ ok: false, error: 'Retranslation failed' }); } });
        port.postMessage(payload);
      });
    }
    return send(payload);
  }
  function screenshot(video, sentence, word, caption) {
    try {
      const frameWidth = video.videoWidth, frameHeight = video.videoHeight;
      if (!frameWidth || !frameHeight) return null;
      const videoRect = video.getBoundingClientRect();
      const captionRect = caption?.getBoundingClientRect();
      const scaleX = videoRect.width ? frameWidth / videoRect.width : 1;
      const scaleY = videoRect.height ? frameHeight / videoRect.height : 1;
      const cssLineHeight = Number.parseFloat(getComputedStyle(caption || video).lineHeight) || 20;
      const lineHeight = Math.max(1, cssLineHeight * scaleY);
      const centerX = captionRect && videoRect.width ? (captionRect.left + captionRect.width / 2 - videoRect.left) * scaleX : frameWidth / 2;
      const centerY = captionRect && videoRect.height ? (captionRect.top + captionRect.height / 2 - videoRect.top) * scaleY : frameHeight / .55;
      const sourceWidth = Math.min(frameWidth, Math.max(lineHeight * 8, (captionRect?.width || videoRect.width || frameWidth) * scaleX + lineHeight * 6));
      const sourceHeight = Math.min(frameHeight, Math.max(lineHeight * 5, (captionRect?.height || lineHeight) * scaleY + lineHeight * 4));
      const scale = Math.min(1, 800 / sourceWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      const context = canvas.getContext('2d'); if (!context) return null;
      const size = Math.max(16, Math.round(Math.min(canvas.width / 32, lineHeight * scale * 1.35)));
      const paddingX = Math.max(12, Math.round(size * .9)), paddingY = Math.max(8, Math.round(size * .55));
      const maxTextWidth = Math.max(1, canvas.width - paddingX * 2);
      const tokens = String(sentence || '').trim().split(/\s+/).filter(Boolean);
      context.font = `600 ${size}px system-ui,sans-serif`;
      const lines = [];
      let line = [];
      for (const token of tokens) {
        if (line.length && context.measureText([...line, token].join(' ')).width > maxTextWidth) {
          lines.push(line); line = [];
        }
        line.push(token);
      }
      if (line.length) lines.push(line);
      const textLineHeight = size * 1.3;
      const canvasHeight = Math.min(Math.round(frameHeight * scale), Math.max(Math.round(sourceHeight * scale), lines.length * textLineHeight + paddingY * 2));
      canvas.height = Math.max(1, canvasHeight);
      context.font = `600 ${size}px system-ui,sans-serif`;
      const cropWidth = canvas.width / scale, cropHeight = canvas.height / scale;
      const cropX = Math.max(0, Math.min(frameWidth - cropWidth, centerX - cropWidth / 2));
      const cropY = Math.max(0, Math.min(frameHeight - cropHeight, centerY - cropHeight / 2));
      context.drawImage(video, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
      if (lines.length) {
        const boxWidth = Math.min(canvas.width, Math.max(...lines.map(items => context.measureText(items.join(' ')).width)) + paddingX * 2);
        const boxHeight = lines.length * textLineHeight + paddingY * 2;
        const x = (canvas.width - boxWidth) / 2, y = (canvas.height - boxHeight) / 2;
        context.fillStyle = 'rgba(0,0,0,.82)'; context.fillRect(x, y, boxWidth, boxHeight);
        const phrase = String(word || '').toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || [];
        const clean = token => (token.toLowerCase().match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/u) || [''])[0];
        const normalized = tokens.map(clean);
        let phraseStart = -1;
        if (phrase.length) phraseStart = normalized.findIndex((_, index) => phrase.every((part, offset) => normalized[index + offset] === part));
        let tokenIndex = 0;
        lines.forEach((items, index) => {
          const text = items.join(' '), textWidth = context.measureText(text).width;
          let left = (canvas.width - textWidth) / 2;
          const baseline = y + paddingY + (index + 1) * textLineHeight - size * .22;
          for (const token of items) {
            const width = context.measureText(token).width;
            context.fillStyle = '#fff'; context.fillText(token, left, baseline);
            if (phraseStart >= 0 && tokenIndex >= phraseStart && tokenIndex < phraseStart + phrase.length) {
              context.fillStyle = '#ffd700'; context.fillRect(left, baseline + 2, width, Math.max(2, Math.round(size / 12)));
            }
            left += width + context.measureText(' ').width;
            tokenIndex++;
          }
        });
      }
      const image = canvas.toDataURL('image/jpeg', .9).split(',')[1];
      return image.length <= 700 * 1024 ? image : null;
    } catch (_) { return null; }
  }
  function dispose(state) {
    if (state.disposed) return;
    state.disposed = true; state.resumeAfterDialog = false; state.importGeneration++; state.lookupGeneration++;
    if (state.audioClip) { state.audioClip.dispose(); state.audioClip = null; }
    state.listeners.forEach(remove => remove()); state.resize.disconnect(); state.captionSource.dispose(); state.host.remove(); state.portal.remove(); releaseParent(state); states.delete(state);
    if (activeState === state) activeState = null;
    delete state.video.__subplayerState;
  }
  function addOrRefresh(video) {
    const state = video.__subplayerState;
    if (!state) { video.__subplayerState = makeState(video); return; }
    if (state.disposed) return;
    mountCaptionHost(state); mountPortal(state);
    state.captionSource.refresh(); position(state);
  }
  function scanVideos(root) {
    if (root.nodeType !== 1) return;
    if (root.matches('video')) addOrRefresh(root);
    root.querySelectorAll('video').forEach(addOrRefresh);
  }
  const observer = new MutationObserver(records => {
    const hosts = new Set(Array.from(states).flatMap(state => [state.host, state.portal]));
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
    states.forEach(state => { SubplayerAppearance.apply(state.caption, appearance); applySecondaryAppearance(state); position(state); });
  });
  let subtitleArrows = false;
  if (typeof browser !== 'undefined' && browser.storage) {
    let arrowsChanged = false;
    const siteKey = 'subtitleAppearanceSites';
    let globalRevision = 0;
    let siteRevision = 0;
    let globalAppearance = null;
    let siteAppearances = {};
    function currentSite() {
      try { if (window.top.location.hostname) return window.top.location.hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { }
      try {
        const ancestors = window.location.ancestorOrigins;
        if (ancestors && ancestors.length) return new URL(ancestors[ancestors.length - 1]).hostname.toLowerCase().replace(/\.$/, '');
      } catch (_) { }
      try { if (document.referrer) return new URL(document.referrer).hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { }
      return window.location.hostname.toLowerCase().replace(/\.$/, '');
    }
    const hostname = currentSite();
    const applyAppearance = () => {
      const selected = siteAppearances && typeof siteAppearances === 'object' ? siteAppearances[hostname] : null;
      appearance = SubplayerAppearance.normalize(selected || globalAppearance);
      states.forEach(state => { SubplayerAppearance.apply(state.caption, appearance); applySecondaryAppearance(state); state.captionSource.setSecondaryLanguage(appearance.secondaryLanguage); position(state); });
    };
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.arrowMode) {
        arrowsChanged = true;
        subtitleArrows = changes.arrowMode.newValue === 'subtitles';
      }
      if (changes.subtitleAppearance) {
        globalRevision++;
        globalAppearance = changes.subtitleAppearance.newValue;
      }
      if (changes[siteKey]) {
        siteRevision++;
        siteAppearances = changes[siteKey].newValue || {};
      }
      if (changes.subtitleAppearance || changes[siteKey]) applyAppearance();
    });
    browser.storage.local.get(['subtitleAppearance', siteKey, 'arrowMode']).then(saved => {
      if (!arrowsChanged) subtitleArrows = saved.arrowMode === 'subtitles';
      if (globalRevision === 0) globalAppearance = saved.subtitleAppearance;
      if (siteRevision === 0) siteAppearances = saved[siteKey] || {};
      applyAppearance();
    }).catch(() => { });
  }
  if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.onMessage) browser.runtime.onMessage.addListener(message => {
    if (!message || !['toggle', 'import', 'settings'].includes(message.action)) return;
    if (message.action === 'toggle') {
      if (!states.size) return;
      enabled = !enabled; refreshAll(); return Promise.resolve({ ok: true, enabled });
    }
    const state = preferredState(); if (!state) return;
    if (message.action === 'settings') { enabled = true; refreshAll(); settings(state, typeof message.open === 'boolean' ? message.open : !state.settingsOpen); }
    else { enabled = true; refreshAll(); state.input.click(); }
    return Promise.resolve({ ok: true });
  });
  window.addEventListener('keydown', event => {
    if (subtitleArrows && enabled && ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
        !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
      const state = preferredState();
      if (!state?.visible || state.dialog || event.composedPath().some(node => node instanceof Element &&
          (node.isContentEditable || node.matches('input,textarea,select,[role=slider],[role=textbox]')))) return;
      const cues = state.imported ? state.cues : state.captionSource.getSelectedCues();
      if (!cues?.length) return;
      const delay = state.imported ? state.offset : 0;
      const now = state.video.currentTime;
      const forward = event.key === 'ArrowRight';
      let target = null;
      for (const cue of cues) {
        const time = Math.max(0, cue.start + delay);
        if (time >= state.video.duration) continue;
        if (forward && time > now + 0.01) { target = time; break; }
        if (!forward && time < now - 0.01 && cue.end + delay <= now) target = time;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (target !== null) state.video.currentTime = target;
      return;
    }
    if (event.altKey && event.shiftKey && event.key.toLowerCase() === 'o') {
      const state = preferredState(); if (!state) return;
      event.preventDefault(); settings(state, !state.settingsOpen);
    }
  }, true);
  document.addEventListener('pointerdown', event => {
    states.forEach(state => {
      if (state.host.contains(event.target) || state.portal.contains(event.target) || state.video === event.target) activeState = state;
    });
  }, true);
  window.addEventListener('click', event => {
    const path = event.composedPath();
    states.forEach(state => {
      if (!state.dialog || path.includes(state.dialog)) return;
      const word = path.includes(state.caption) && path.some(node => node instanceof Element && node.matches('.word'));
      if (word && state.dialog.classList.contains('menu')) return;
      const rect = state.video.getBoundingClientRect();
      const surface = path.includes(state.mountParent) && !path.includes(state.host) &&
        event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom &&
        !event.target.closest('button,a,input,textarea,select,[role=slider],[role=button]');
      // A player click would toggle playback again after closeDialog resumes it.
      if (word || (state.resumeAfterDialog && (path.includes(state.video) || surface))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      closeDialog(state);
    });
  }, true);
})();
