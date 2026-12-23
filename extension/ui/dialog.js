'use strict';

globalThis.SubplayerDialog = function({ recordLatency }) {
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
    if (dialog.classList.contains('menu')) recordLatency(state);
  }
  function closeDialog(state) {
    if (!state.dialog) return;
    if (state.audioClip) { state.audioClip.dispose(); state.audioClip = null; }
    state.phraseStart = null;
    state.lookupGeneration++; state.dialog.remove(); state.dialog = null;
    state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected'));
    state.transcript.clearSelection();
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
    const row = state.dialogReturn?.closest?.('.transcript-row');
    const rect = (row?.isConnected ? row : state.caption).getBoundingClientRect();
    const above = rect.top - 26, below = window.innerHeight - rect.bottom - 26;
    const besideRow = row?.isConnected && rect.left >= width + 26;
    if (dialog.classList.contains('menu')) {
      const available = besideRow ? window.innerHeight - 24 : Math.max(above, below);
      dialog.style.maxHeight = available >= 120 ? Math.min(available, window.innerHeight - 24) / sy + 'px' : '';
    }
    const height = dialog.getBoundingClientRect().height;
    let left = rect.left + (rect.width - width) / 2;
    let top = rect.top - height - 14;
    if (top < 12 && rect.bottom + height + 26 <= window.innerHeight) top = rect.bottom + 14;
    if (besideRow) {
      left = rect.left - width - 14; top = rect.top + (rect.height - height) / 2;
    }
    if (dialog.classList.contains('panel')) { left = (window.innerWidth - width) / 2; top = (window.innerHeight - height) / 2; }
    dialog.style.left = (Math.max(12, Math.min(window.innerWidth - width - 12, left)) - portalRect.left) / sx + 'px';
    dialog.style.top = (Math.max(12, Math.min(window.innerHeight - height - 12, top)) - portalRect.top) / sy + 'px';
  }
  function sectionTitle(text) {
    const title = document.createElement('h3'); title.className = 'section-title'; title.textContent = text; return title;
  }
  return { mountDialog, layoutDialog, closeDialog, sectionTitle };
};
