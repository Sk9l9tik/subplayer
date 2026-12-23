'use strict';

globalThis.SubplayerController = function({ session, states, previewSelector, button, styleText, setStatus, mountCaptionHost, mountPortal, releaseParent, position, showWord, display, clearCaption, showPage, layoutDialog, closeDialog, savePosition, createTranscript }) {
  const MAX_FILE = 2 * 1024 * 1024;
  const MAX_CUES = 20000;
  const storage = typeof browser !== 'undefined' && !browser.extension?.inIncognitoContext && browser.storage?.local;
  let mediaWrites = Promise.resolve();
  function mediaKey(video) {
    const url = new URL(location.href);
    const origin = url.protocol === 'file:' ? 'file://' : url.origin;
    let identity;
    if (/(^|\.)youtube\.com$/.test(url.hostname)) {
      const id = url.searchParams.get('v') || /^\/(?:shorts|embed)\/([^/]+)/.exec(url.pathname)?.[1];
      if (!id) return null;
      identity = url.origin + '/watch?v=' + id;
    } else {
      const src = video.currentSrc || video.getAttribute('src') || '';
      if ((!src || src.startsWith('blob:')) && document.querySelectorAll('video').length !== 1) return null;
      if (!src || src.startsWith('blob:')) identity = origin + url.pathname + url.search;
      else identity = origin + url.pathname + url.search + '\n' + new URL(src, location.href).href;
    }
    if (!/^https?:|^file:/.test(identity)) return null;
    let a = 2166136261, b = 0x9e3779b9;
    for (let i = 0; i < identity.length; i++) { a = Math.imul(a ^ identity.charCodeAt(i), 16777619); b = Math.imul(b ^ identity.charCodeAt(i), 2246822519); }
    return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
  }
  function saveMedia(state, value) {
    const key = state.mediaKey;
    if (!key || !storage?.get || !storage?.set) return;
    mediaWrites = mediaWrites.then(async () => {
      const data = await storage.get('subtitleMedia');
      const records = data.subtitleMedia && typeof data.subtitleMedia === 'object' ? data.subtitleMedia : {};
      delete records[key];
      if (value) records[key] = value;
      while (Object.keys(records).length > 10 || JSON.stringify(records).length > 8 * 1024 * 1024) delete records[Object.keys(records)[0]];
      await storage.set({ subtitleMedia: records });
    }).catch(() => setStatus(state, 'Could not save subtitles'));
  }
  function preferredState() {
    const visible = [];
    for (const state of states) {
      const video = state.video;
      if (!video.isConnected || state.disposed || !video.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (document.fullscreenElement && !document.fullscreenElement.contains(video)) continue;
      const box = video.getBoundingClientRect();
      const width = Math.min(innerWidth, box.right) - Math.max(0, box.left);
      const height = Math.min(innerHeight, box.bottom) - Math.max(0, box.top);
      if (width > 0 && height > 0) visible.push({ state, area: width * height });
    }
    visible.sort((a, b) => b.area - a.area);
    return visible.find(({ state }) => state.video.closest('#movie_player'))?.state ||
      visible.find(({ state }) => state === session.activeState)?.state || visible[0]?.state;
  }
  function settings(state, open) {
    state.settingsOpen = open;
    state.bar.classList.toggle('hidden', !open);
    position(state);
  }
  function makeState(video) {
    const host = document.createElement('div');
    const portal = document.createElement('div');
    host.dataset.subplayerUi = portal.dataset.subplayerUi = 'player';
    host.style.cssText = 'all:initial;position:absolute;z-index:2147483647;pointer-events:none';
    portal.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'open' });
    const portalShadow = portal.attachShadow({ mode: 'open' });
    const portalStyle = document.createElement('style'); portalStyle.textContent = styleText;
    const portalTools = document.createElement('div'); portalTools.className = 'tools';
    portalShadow.append(portalStyle, portalTools);
    const style = document.createElement('style'); style.textContent = styleText;
    const root = document.createElement('div'); root.className = 'root';
    const caption = document.createElement('div'); caption.translate = false; caption.className = 'caption hidden'; SubplayerAppearance.apply(caption, session.appearance);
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
    const state = { manual: session.manual, video, host, portal, shadow, root, caption, bar, tools: portalTools, status, input, delayLabel, delayInput, siteCaptions, trackSwitch, cues: null, imported: false, offset: 0, visible: session.enabled, sentence: '', listeners: [], disposed: false, importGeneration: 0, importTimer: null, settingsOpen: false, dialog: null, dialogReturn: null, lookupGeneration: 0, resumeAfterDialog: false };
    mountCaptionHost(state); mountPortal(state);
    function listen(target, name, fn, options) {
      target.addEventListener(name, fn, options);
      state.listeners.push(() => target.removeEventListener(name, fn, options));
    }
    state.transcript = createTranscript(state, listen, () => settings(state, false));
    function updateTrackSwitch(selected) {
      state.transcript.schedule();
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
      if (state.imported) { saveMedia(state, { text: state.importText, offset: value }); state.importTimer(); state.transcript.schedule(); }
    });
    listen(siteCaptions, 'click', () => {
      state.importGeneration++; state.imported = false; state.cues = null; state.importText = ''; state.offset = 0; delayInput.value = '0';
      saveMedia(state, null);
      delayLabel.classList.add('hidden'); siteCaptions.classList.add('hidden'); updateTrackSwitch(state.captionSource.getSelectedTrack()); state.captionSource.setEnabled(session.enabled, false); position(state);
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
    listen(hide, 'click', () => { session.enabled = false; refreshAll(); });
    listen(closeSettings, 'click', () => settings(state, false));
    for (const event of ['timeupdate', 'seeked', 'loadedmetadata', 'emptied']) listen(video, event, () => {
      syncMedia(state);
      if (state.imported && state.importTimer) state.importTimer();
    });
    for (const event of ['popstate', 'yt-navigate-finish']) listen(window, event, () => syncMedia(state));
    const mediaTimer = setInterval(() => syncMedia(state), 1000);
    state.listeners.push(() => clearInterval(mediaTimer));
    listen(video, 'timeupdate', () => {
      if (state.pages?.more && !state.press && !state.dialog) showPage(state);
    });
    listen(video, 'seeking', () => { if (state.pages) { state.pages = null; state.captionText = ''; } });
    listen(window, 'resize', () => position(state)); listen(window, 'scroll', () => { if (state.dialog) layoutDialog(state, state.dialog); }, true);
    listen(document, 'transitionend', () => position(state), true); listen(document, 'animationend', () => position(state), true);
    listen(document, 'fullscreenchange', () => {
      const remount = () => { if (state.disposed) return; mountCaptionHost(state); mountPortal(state); position(state); };
      remount(); setTimeout(remount, 0);
    });
    SubplayerInteractions({ state, listen, position, savePosition, display });
    listen(caption, 'contextmenu', event => { event.preventDefault(); event.stopPropagation(); session.activeState = state; settings(state, true); });
    const resize = new ResizeObserver(() => position(state)); resize.observe(video); resize.observe(bar); state.resize = resize;
    state.captionSource = SubplayerCaptions.attach(video, (text, secondary) => {
      if (state.disposed || state.imported) return;
      state.secondaryText = secondary;
      state.transcript.schedule();
      clearTimeout(state.clearTimer);
      if (text) display(state, text, secondary);
      else if (session.enabled && state.captionText && !video.seeking && !state.captionSource?.getSelectedTrack() &&
          video.closest('.html5-video-player') && !video.closest(previewSelector)) {
        // The player may remove both DOM lines one frame before inserting the next window.
        state.clearTimer = setTimeout(() => clearCaption(state), 90);
      } else clearCaption(state);
    });
    state.captionSource.setTrackChangeListener(updateTrackSwitch);
    state.captionSource.setSecondaryLanguage(session.appearance.secondaryLanguage);
    state.captionSource.setEnabled(session.enabled);
    position(state); states.add(state); syncMedia(state); return state;
  }
  function refresh(state) {
    state.visible = session.enabled;
    if (!session.enabled) {
      state.press = null;
      state.caption.classList.remove('dragging');
      closeDialog(state);
    }
    position(state); state.captionSource.setEnabled(session.enabled, state.imported);
    if (session.enabled && state.imported && state.importTimer) state.importTimer();
  }
  function refreshAll() { states.forEach(refresh); }
  function applyImport(state, text, cues, offset) {
    state.cues = cues; state.importText = text; state.imported = true; state.offset = offset; state.delayInput.value = String(offset);
    state.delayLabel.classList.remove('hidden'); state.siteCaptions.classList.remove('hidden'); state.updateTrackSwitch(state.captionSource.getSelectedTrack());
    if (!state.importTimer) state.importTimer = () => {
      if (state.disposed || !state.imported) return;
      const cuesNow = SubplayerSubtitles.activeAt(state.cues, state.video.currentTime - state.offset);
      if (cuesNow.length) display(state, cuesNow.map(cue => cue.text).join(' ')); else clearCaption(state);
    };
    state.transcript.schedule();
    refresh(state);
  }
  function syncMedia(state) {
    const key = mediaKey(state.video);
    if (key === state.mediaKey) return;
    state.mediaKey = key;
    const generation = ++state.importGeneration;
    if (state.imported) {
      state.imported = false; state.cues = null; state.importText = ''; state.offset = 0; state.delayInput.value = '0';
      state.delayLabel.classList.add('hidden'); state.siteCaptions.classList.add('hidden');
      clearCaption(state); state.captionSource.setEnabled(session.enabled, false); state.captionSource.refresh(); state.transcript.schedule();
    }
    if (!key || !storage?.get) return;
    mediaWrites.then(() => storage.get('subtitleMedia')).then(data => {
      if (state.disposed || generation !== state.importGeneration || state.mediaKey !== key) return;
      const record = data.subtitleMedia?.[key];
      if (typeof record?.text !== 'string' || record.text.length > MAX_FILE || !Number.isFinite(record.offset) || Math.abs(record.offset) > 3600) return;
      const cues = SubplayerSubtitles.parse(record.text).slice(0, MAX_CUES);
      if (!cues.length) return;
      applyImport(state, record.text, cues, record.offset);
      setStatus(state, 'Restored ' + cues.length + ' cues');
    }).catch(() => setStatus(state, 'Could not restore subtitles'));
  }
  async function loadFile(state) {
    const file = state.input.files && state.input.files[0]; state.input.value = ''; if (!file) return;
    const generation = ++state.importGeneration;
    if (file.size > MAX_FILE) { setStatus(state, 'File exceeds 2 MB limit'); return; }
    try {
      const text = await file.text();
      if (state.disposed || generation !== state.importGeneration) return;
      const cues = SubplayerSubtitles.parse(text).slice(0, MAX_CUES);
      if (!cues.length) { setStatus(state, 'No valid SRT/VTT cues found'); return; }
      session.enabled = true;
      applyImport(state, text, cues, 0);
      saveMedia(state, { text, offset: 0 });
      setStatus(state, 'Imported ' + cues.length + ' cues'); refreshAll();
    } catch (_) { if (!state.disposed && generation === state.importGeneration) setStatus(state, 'Could not read subtitle file'); }
  }
  function dispose(state) {
    if (state.disposed) return;
    clearTimeout(state.clearTimer);
    clearTimeout(state.prefetchTimer);
    state.disposed = true; state.resumeAfterDialog = false; state.importGeneration++; state.lookupGeneration++;
    if (state.audioClip) { state.audioClip.dispose(); state.audioClip = null; }
    state.listeners.forEach(remove => remove()); state.resize.disconnect(); state.captionSource.dispose(); state.host.remove(); state.portal.remove(); releaseParent(state); states.delete(state);
    if (session.activeState === state) session.activeState = null;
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
  return { scanVideos, dispose, preferredState, settings, refreshAll };
};
