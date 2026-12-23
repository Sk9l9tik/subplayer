'use strict';

globalThis.SubplayerRenderer = function({ session, previewSelector, MAX_TEXT, button, bindWord, position, prefetch }) {
  function applySecondaryAppearance(state) {
    const row = state.caption.querySelectorAll('.caption-row')[1];
    if (row) SubplayerAppearance.applySecondary(row, session.appearance.secondaryAppearance);
  }
  function animateCaptionRoll(state, previous, growing, shifted) {
    const row = state.caption.firstElementChild;
    const distance = parseFloat(getComputedStyle(row).lineHeight);
    if (!distance || state.video.seeking || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const player = state.video.closest('.html5-video-player');
    if (growing && row.scrollTop <= previous.scroll + distance / 2) {
      // Word-by-word updates replace the DOM before the current slide has finished.
      const motion = previous.motion;
      if (motion) {
        if (motion.effect.target === previous.row) {
          motion.effect.target = row;
          if (previous.outgoing) state.caption.append(previous.outgoing);
        } else {
          row.firstElementChild.style.position = 'relative';
          motion.effect.target = row.firstElementChild;
        }
      }
      return;
    }
    const timing = player ? { duration: 350, easing: 'ease-in-out' }
      : { duration: 160, easing: 'cubic-bezier(.2,.65,.35,1)' };
    const source = player?.querySelector('.ytp-caption-window-container');
    for (const animation of source?.getAnimations({ subtree: true }) || []) {
      const effect = animation.effect;
      if (!effect || animation.playState !== 'running') continue;
      const { duration, easing, iterations } = effect.getTiming();
      const frames = effect.getKeyframes();
      if (iterations !== 1 || !(duration > 0 && duration <= 1500) || animation.playbackRate <= 0) continue;
      if (!frames.some(frame => frame.transform || frame.translate || frame.top || frame.marginTop)) continue;
      timing.duration = duration / animation.playbackRate;
      timing.easing = easing === 'linear' ? frames[0].easing : easing;
      break;
    }
    if (growing) {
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
  function showPage(state) {
    const pages = state.pages, row = state.caption.firstElementChild;
    const line = row.firstElementChild;
    const height = row.getBoundingClientRect().height;
    if (!height) return;
    // A single source line may wrap several times at the chosen width and zoom.
    const fragments = line.getClientRects();
    if (!fragments.length) return;
    const count = 1 + Math.round(2 * (fragments[fragments.length - 1].top - fragments[0].top) / height);
    const last = Math.floor((count - 1) / 2);
    const now = state.video.currentTime;
    if (pages.growing && count > pages.count && pages.count % 2 === 0 && !pages.more) pages.index++;
    pages.growing = false;
    if (pages.index < last && now - pages.since >= 1.5) pages.index++;
    pages.index = Math.min(last, pages.index);
    if (pages.index !== pages.shown) pages.since = now;
    pages.shown = pages.index;
    pages.count = count;
    pages.more = pages.index < last;
    line.style.top = -2 * pages.index * parseFloat(state.caption.style.lineHeight) + 'px';
  }
  function display(state, text, secondary = '') {
    if (!state.visible || !session.enabled) return;
    if (state.press) { state.press.pending = [text, secondary]; return; }
    if (!text) { clearCaption(state); return; }
    text = String(text).slice(0, MAX_TEXT); secondary = String(secondary).slice(0, MAX_TEXT);
    clearTimeout(state.clearTimer);
    const key = text + '\u0000' + secondary;
    if (state.captionText === key && !state.caption.classList.contains('hidden')) return;
    const paged = !state.imported && state.video.closest(previewSelector);
    if (!paged) state.pages = null;
    if (paged) {
      const pages = state.pages;
      if (pages && text.startsWith(pages.source)) {
        pages.growing = text !== pages.source;
        pages.source = text;
      } else {
        // YouTube often sends A+B, B+C, C+D. Do not replay B on the next page.
        const tail = pages?.source.split('\n').at(-1);
        let skip = 0;
        if (tail && pages.count % 2 === 0 && text.startsWith(tail + '\n')) skip = tail.length + 1;
        if (tail && pages.count % 2 === 1 && pages.source.endsWith('\n' + text)) skip = text.length - tail.length;
        state.pages = { source: text, skip, index: 0 };
      }
      text = text.slice(state.pages.skip);
    }
    const growing = state.captionText && text.length > state.sentence.length && text.startsWith(state.sentence);
    const rolling = !state.imported && (state.video.closest('.html5-video-player') || growing || (state.sentence === text && state.caption.firstElementChild?.classList.contains('rolling')));
    const previousRow = state.captionText && state.caption.firstElementChild;
    const previous = previousRow && { row: previousRow, scroll: previousRow.scrollTop };
    if (previous && growing && !paged && !state.imported) {
      previous.motion = previousRow.getAnimations({ subtree: true }).find(a => a.playState === 'running');
      previous.outgoing = state.caption.querySelector('.outgoing');
    }
    const lastBreak = state.sentence.lastIndexOf('\n');
    const tail = lastBreak >= 0 ? state.sentence.slice(lastBreak + 1).trim() : '';
    const shifted = tail && text !== state.sentence && (text === tail || text.startsWith(tail + '\n') || text.startsWith(tail + ' '));
    state.captionText = key; state.sentence = text; state.caption.querySelectorAll('.selected').forEach(node => node.classList.remove('selected')); state.caption.replaceChildren();
    [text, secondary].filter(Boolean).forEach((sentence, index) => {
      const row = document.createElement('div'); row.className = 'caption-row'; row.dataset.sentence = sentence;
      if (index === 0 && paged) row.classList.add('paged');
      else if (index === 0 && rolling) row.classList.add('rolling');
      if (index === 1) SubplayerAppearance.applySecondary(row, session.appearance.secondaryAppearance);
      const line = document.createElement('span'); line.className = 'caption-line';
      renderWords(state, sentence, row, line);
      row.append(line); state.caption.append(row);
    });
    if (!state.phraseStart?.isConnected) state.phraseStart = null;
    prefetch(state, text);
    state.caption.classList.remove('hidden'); position(state);
    if (!paged && previous && !state.imported && (growing || shifted)) animateCaptionRoll(state, previous, growing, shifted);
  }
  function clearCaption(state) {
    if (state.press) { state.press.pending = ['']; return; }
    state.pages = null;
    state.caption.classList.add('hidden'); state.captionText = '';
  }
  function splitWords(sentence) {
    return sentence.split(/([\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‑-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*)/u);
  }
  function renderWords(state, sentence, row, line) {
    const dialogue = sentence.replace(/([.!?])\s*([-–—])\s+(?=\S)/g, '$1\n$2 ');
    let tokenOffset = 0;
    for (const [index, token] of splitWords(dialogue).entries()) {
      if (index % 2 === 0) { if (token) line.append(token); continue; }
      const word = button(token); word.className = 'word';
      const offset = sentence.indexOf(token, tokenOffset);
      word.dataset.offset = Math.max(0, offset);
      if (offset >= 0) tokenOffset = offset + token.length;
      bindWord(state, word, token, sentence, row);
      line.append(word);
    }
  }
  return { display, clearCaption, showPage, applySecondaryAppearance, splitWords, renderWords };
};
