'use strict';

globalThis.SubplayerPositioning = function({ session, previewSelector, layoutDialog, showPage }) {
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
    // Ignore player mutations while the drag handler owns the caption transform.
    if (state.disposed || (state.press?.bounds && !state.press.released)) return;
    mountCaptionHost(state);
    const rect = state.video.getBoundingClientRect();
    const parent = state.mountParent, parentRect = parent.getBoundingClientRect();
    const scaleX = parent.offsetWidth ? parentRect.width / parent.offsetWidth : 1;
    const scaleY = parent.offsetHeight ? parentRect.height / parent.offsetHeight : 1;
    const sx = scaleX || 1, sy = scaleY || 1;
    const width = rect.width / sx, height = rect.height / sy;
    const px = value => Math.round(value * 1000) / 1000 + 'px';
    state.host.style.display = state.visible && session.enabled && rect.width && rect.height && document.fullscreenElement !== state.video ? 'block' : 'none';
    state.host.style.left = px((rect.left - parentRect.left) / sx - parent.clientLeft + parent.scrollLeft);
    state.host.style.top = px((rect.top - parentRect.top) / sy - parent.clientTop + parent.scrollTop);
    state.host.style.width = px(width); state.host.style.height = px(height);
    state.root.style.left = '0px'; state.root.style.top = '0px';
    state.root.style.width = px(width); state.root.style.height = px(height);
    const preview = state.video.closest(previewSelector);
    const scale = preview ? Math.min(1, Math.max(.3, width / 950)) : 1;
    state.caption.style.setProperty('--caption-scale', scale);
    // Firefox resolves lh against the unzoomed parent in thumbnail players.
    state.caption.style.setProperty('--two-lines', preview ? px(2 * parseFloat(state.caption.style.lineHeight)) : '');
    const leftInset = Math.max(0, session.appearance.leftOffset || 0);
    const transcriptInset = state.transcript.layout() / sx;
    const rightInset = Math.max(transcriptInset, session.appearance.rightOffset || 0);
    if (!leftInset && !rightInset) {
      state.caption.style.width = session.appearance.width + '%';
      state.caption.style.left = (100 - session.appearance.width) / 2 + '%';
      state.caption.style.right = '';
      state.caption.style.maxWidth = '';
    } else {
      const boundedLeft = Math.min(leftInset, width);
      const boundedRight = Math.min(rightInset, Math.max(0, width - boundedLeft));
      const available = Math.max(0, width - boundedLeft - boundedRight);
      const renderedWidth = available * session.appearance.width / 100;
      const free = available - renderedWidth;
      state.caption.style.width = px(renderedWidth);
      state.caption.style.left = px(boundedLeft + free / 2);
      state.caption.style.right = px(boundedRight + free / 2);
      state.caption.style.maxWidth = '';
    }
    const primary = state.caption.firstElementChild;
    if (state.pages && primary) showPage(state);
    else if (primary?.classList.contains('rolling')) {
      // Use actual line positions, including fractional scaling and inline button metrics.
      const lines = primary.firstElementChild.getClientRects();
      primary.scrollTop = lines.length > 2 ? (lines[lines.length - 2].top - lines[0].top) / sy : 0;
    }
    state.bar.style.maxWidth = Math.max(0, width - 8) + 'px';
    const barInset = state.settingsOpen && !preview && state.video.closest('.html5-video-player')
      ? Math.min(height / 3, controlInset(state, rect) / sy) : 0;
    state.bar.style.bottom = px(barInset + 4);
    state.bar.style.maxHeight = Math.max(0, height - barInset - 8) + 'px';
    const toolbarHeight = state.settingsOpen ? barInset + state.bar.getBoundingClientRect().height / sy + 12 : 0;
    const space = Math.max(0, height - state.caption.getBoundingClientRect().height / sy);
    state.caption.style.top = session.appearance.alignment === 'top' ? Math.min(space, session.appearance.topOffset * scale) + 'px' : '';
    state.caption.style.bottom = session.appearance.alignment === 'bottom' ? Math.min(space, Math.max(toolbarHeight, session.appearance.bottomOffset * scale, preview ? 0 : controlInset(state, rect) / sy)) + 'px' : '';
    state.caption.style.translate = '';
    if (state.manual && state.captionText) {
      const lines = Array.from(state.caption.querySelectorAll('.caption-row .caption-line'), line => line.getBoundingClientRect());
      const box = state.caption.getBoundingClientRect();
      const dx = Math.max(rect.left - Math.min(...lines.map(line => line.left)),
        Math.min(rect.right - transcriptInset * sx - Math.max(...lines.map(line => line.right)), state.manual.x * rect.width));
      const dy = Math.max(rect.top - box.top, Math.min(rect.bottom - box.bottom, state.manual.y * rect.height));
      if (state.press?.drag && Math.abs(dx) < 1 && Math.abs(dy) < 1) state.manual = null;
      else state.caption.style.translate = px(dx / sx) + ' ' + px(dy / sy);
    }
    if (state.dialog) layoutDialog(state, state.dialog);
  }
  return { position, mountCaptionHost, mountPortal, releaseParent };
};
