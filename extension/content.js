(function() {
  'use strict';
  if (window.__subplayerContentLoaded) return;
  window.__subplayerContentLoaded = true;

  const MAX_TEXT = 8192;
  const states = new Set();
  function button(text) {
    const element = document.createElement('button');
    element.type = 'button'; element.className = 'button'; element.textContent = text;
    return element;
  }
  const previewSelector = 'ytd-video-preview, ytd-moving-thumbnail-renderer, #inline-preview-player, .ytp-inline-preview-ui';
  function setStatus(state, value) { state.status.textContent = String(value).slice(0, 300); }
  const session = { enabled: true, activeState: null, appearance: SubplayerAppearance.normalize(null), manual: null, screenshotMode: 'crop' };
  const common = { session, states, previewSelector, MAX_TEXT, button, setStatus, styleText: SubplayerStyles };
  const translation = SubplayerTranslation();
  const vocabulary = SubplayerVocabulary(translation.send);
  const dialogs = SubplayerDialog(vocabulary);
  const audio = SubplayerAudioEditor({ button, sectionTitle: dialogs.sectionTitle });
  const anki = SubplayerAnkiDialog({ ...common, ...translation, ...dialogs });
  const dictionary = SubplayerDictionaryCard({ ...common, ...audio, ...dialogs, ...translation, ...anki,
    activate(state) { session.activeState = state; } });
  const selection = SubplayerSelection({ states, send: translation.send, showWord: dictionary.showWord });
  const renderer = SubplayerRenderer({ ...common, ...selection, ...vocabulary, position: state => position(state) });
  const geometry = SubplayerPositioning({ ...common, ...dialogs, showPage: renderer.showPage });
  const { position } = geometry;
  const { closeDialog } = dialogs;
  const { applySecondaryAppearance } = renderer;
  const { scanVideos, dispose, preferredState, settings, refreshAll } = SubplayerController({
    ...common, ...dialogs, ...geometry, ...renderer, ...dictionary, savePosition
  });
  function currentSite() {
    try { if (window.top === window || window.top.location.hostname) return window.top.location.hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { }
    try {
      const ancestors = window.location.ancestorOrigins;
      if (ancestors && ancestors.length) return new URL(ancestors[ancestors.length - 1]).hostname.toLowerCase().replace(/\.$/, '');
    } catch (_) { }
    try { if (document.referrer) return new URL(document.referrer).hostname.toLowerCase().replace(/\.$/, ''); } catch (_) { }
    return window.location.hostname.toLowerCase().replace(/\.$/, '');
  }
  const hostname = currentSite();
  const saved = Object.create(null);
  const appearanceKeys = ['subtitleAppearance', 'subtitleAppearanceSites', 'subtitleAppearanceFullscreen', 'subtitleAppearanceFullscreenSites'];
  function applyAppearance() {
    session.appearance = SubplayerAppearance.resolve(saved, hostname, !!document.fullscreenElement);
    states.forEach(state => {
      SubplayerAppearance.apply(state.caption, session.appearance);
      applySecondaryAppearance(state);
      state.captionSource.setSecondaryLanguage(session.appearance.secondaryLanguage);
      position(state);
    });
  }
  function applyPosition(value) {
    session.manual = value && [value.x, value.y].every(n => Number.isFinite(n) && Math.abs(n) <= 1) ? value : null;
    states.forEach(state => { if (!state.press?.drag) { state.manual = session.manual; position(state); } });
  }
  let writes = Promise.resolve();
  function savePosition(state) {
    const value = state?.manual || null;
    session.manual = value;
    if (!hostname || typeof browser === 'undefined' || !browser.storage?.local?.set) return;
    writes = writes.then(async () => {
      const { subtitlePositions = {} } = await browser.storage.local.get('subtitlePositions');
      if (value) subtitlePositions[hostname] = { x: value.x, y: value.y };
      else delete subtitlePositions[hostname];
      await browser.storage.local.set({ subtitlePositions });
    }).catch(error => console.warn('Subplayer: position not saved', error));
    return writes;
  }
  document.addEventListener('fullscreenchange', applyAppearance);
  let positionFrame;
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
    if (changes.some(record => record.target instanceof HTMLVideoElement)) {
      states.forEach(position);
    } else if (changes.length && !positionFrame) positionFrame = requestAnimationFrame(() => {
      positionFrame = null;
      states.forEach(position);
    });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'controls'] }); scanVideos(document.documentElement);
  if (document.fonts) document.fonts.addEventListener('loadingdone', () => {
    states.forEach(state => { SubplayerAppearance.apply(state.caption, session.appearance); applySecondaryAppearance(state); position(state); });
  });
  let subtitleArrows = false;
  if (typeof browser !== 'undefined' && browser.storage) {
    const keys = [...appearanceKeys, 'arrowMode', 'screenshotMode', 'subtitlePositions'];
    function update(values) {
      Object.assign(saved, values);
      if (Object.hasOwn(values, 'arrowMode')) subtitleArrows = values.arrowMode === 'subtitles';
      if (Object.hasOwn(values, 'screenshotMode')) {
        session.screenshotMode = values.screenshotMode === 'full' ? 'full' : 'crop';
        states.forEach(state => state.dialog?.refreshScreenshot?.());
      }
      if (Object.hasOwn(values, 'subtitlePositions')) applyPosition(values.subtitlePositions?.[hostname]);
      if (appearanceKeys.some(key => Object.hasOwn(values, key))) applyAppearance();
    }
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local') update(Object.fromEntries(keys.filter(key => changes[key]).map(key => [key, changes[key].newValue])));
    });
    browser.storage.local.get(keys).then(values => {
      update(Object.fromEntries(keys.filter(key => !Object.hasOwn(saved, key) && Object.hasOwn(values, key)).map(key => [key, values[key]])));
    }).catch(() => {});
  }
  if (typeof browser !== 'undefined' && browser.runtime && browser.runtime.onMessage) browser.runtime.onMessage.addListener(message => {
    if (!message || !['toggle', 'subtitleState', 'resetPosition', 'import', 'settings'].includes(message.action)) return;
    if (!states.size) return;
    if (message.action === 'toggle' || message.action === 'subtitleState') {
      if (message.action === 'toggle') {
        session.enabled = typeof message.enabled === 'boolean' ? message.enabled : !session.enabled;
        refreshAll();
      }
      return Promise.resolve({ ok: true, enabled: session.enabled, moved: Array.from(states).some(state => state.manual) });
    }
    if (message.action === 'resetPosition') {
      states.forEach(state => { state.manual = null; position(state); });
      return Promise.resolve(savePosition(null)).then(() => ({ ok: true, moved: false }));
    }
    const state = preferredState(); if (!state) return;
    if (message.action === 'settings') { session.enabled = true; refreshAll(); settings(state, typeof message.open === 'boolean' ? message.open : !state.settingsOpen); }
    else { session.enabled = true; refreshAll(); state.input.click(); }
    return Promise.resolve({ ok: true });
  });
  window.addEventListener('keydown', event => {
    if (subtitleArrows && session.enabled && ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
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
      if (state.host.contains(event.target) || state.portal.contains(event.target) || state.video === event.target) session.activeState = state;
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
