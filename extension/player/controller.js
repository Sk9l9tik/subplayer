'use strict';

globalThis.SubplayerController = function({ session, states, previewSelector, button, styleText, setStatus, mountCaptionHost, mountPortal, releaseParent, position, showWord, display, clearCaption, showPage, layoutDialog, closeDialog, savePosition }) {
  const MAX_FILE = 2 * 1024 * 1024;
  const MAX_CUES = 20000;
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
    for (const event of ['timeupdate', 'seeked', 'loadedmetadata']) listen(video, event, () => { if (state.imported && state.importTimer) state.importTimer(); });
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
    position(state); states.add(state); return state;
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
      session.enabled = true;
      if (!state.importTimer) state.importTimer = () => {
        if (state.disposed || !state.imported) return;
        const cuesNow = SubplayerSubtitles.activeAt(state.cues, state.video.currentTime - state.offset);
        if (cuesNow.length) display(state, cuesNow.map(cue => cue.text).join(' ')); else clearCaption(state);
      };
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
